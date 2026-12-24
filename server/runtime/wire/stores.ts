import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';
import { repairDanglingPiOwners } from './pi-owner-repair.ts';
import { Store } from '../../store/index.ts';
import { Knowledge, AboutYou, MemoryProposals, PeopleStore } from '../../memory/index.ts';
import { ViewSettings, Preferences } from '../../identity/index.ts';
import { CurrencyConverter } from '../../spend/index.ts';
import { RoutineScriptStore, WeatherLookup } from '../../tools/index.ts';
import { Execution } from '../../execution/index.ts';
import { StandingActions, StandingGrants, WatchSources } from '../../work/index.ts';
import {
  Requesters,
  createLibraryLinks,
  Attachments,
  Interactions,
  ResultLinks,
} from '../../conversation/index.ts';
import { Policy, invalidateStaleResponsibilityCards } from '../../policy/index.ts';
import { NativeSkills, SkillProposals } from '../../skills/index.ts';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import {
  ChatOperationReferences,
  MessageReactionStorage,
  MessageReplyStorage,
  RequestDispatches,
} from '../../application/index.ts';
import { ConnectionSettings } from '../../http/index.ts';
import { BotNames } from '../../bots/index.ts';
import { Privacy, WORKSPACE_OWNER } from '../../access/index.ts';
import { Groups } from '../../groups/index.ts';
import { pagesHostName, createPages } from '../../pages/index.ts';
import type { ChatRow } from '../../store/index.ts';
import type { PiStorage } from '../pi-boundary.ts';
import type { Late } from './late.ts';
import type { Supplied } from './options.ts';

type Before = Pick<
  Supplied,
  | 'directory'
  | 'suppliedPeople'
  | 'connectionConfig'
  | 'everydayOptions'
  | 'pagesOptions'
  | 'clock'
  | 'watchOptions'
>;

export async function wireStores(before: Before, late: Late) {
  const {
    directory,
    suppliedPeople,
    connectionConfig,
    everydayOptions,
    pagesOptions,
    clock,
    watchOptions,
  } = before;
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const store = new Store(join(directory, 'app.sqlite'));
  const routineScripts = new RoutineScriptStore(store.db, { now: clock });
  const watchSources = new WatchSources(store.db, { now: clock, limits: watchOptions.arrivals });
  const standingActions = new StandingActions(store.db, { now: clock });
  const standingGrants = new StandingGrants();
  const chatOperationReferences = new ChatOperationReferences(store.db);
  const messageReactions = new MessageReactionStorage(store.db, (work) => store.tx(work));
  const messageReplies = new MessageReplyStorage(store.db);
  const requestDispatches = new RequestDispatches(
    store.db,
    (runId) => chatOperationReferences.isMappedRun(runId),
    (runId) => late.isPersonRequestRun(runId),
  );
  const weather = new WeatherLookup({
    geocodingUrl: process.env.BOTROOM_GEOCODING_URL || undefined,
    forecastUrl: process.env.BOTROOM_WEATHER_URL || undefined,
    now: clock,
    ...(everydayOptions.fetch ? { fetch: everydayOptions.fetch } : {}),
  });
  const currency = new CurrencyConverter({
    now: clock,
    provider: process.env.BOTROOM_FX_PROVIDER || undefined,
    baseUrl: process.env.BOTROOM_FX_URL || undefined,
    ...(everydayOptions.fetch ? { fetch: everydayOptions.fetch } : {}),
  });
  const connections = new ConnectionSettings(store, connectionConfig);
  const knowledge = new Knowledge(store, join(directory, 'knowledge'));
  const execution = new Execution(store.db);
  const policy = new Policy(store, { changed: () => execution.tick() });
  knowledge.policy = policy;
  policy.applyKnowledge = (payload, receipt) => knowledge.applyShare(payload, receipt);
  knowledge.recoverReviews();
  execution.policy = policy;
  policy.computers = execution.access;
  const requesters = new Requesters(store.db);
  late.requestEnd = null;
  const privacy = new Privacy(store);
  privacy.migrate();
  const groups = new Groups(store);
  privacy.groups = groups;
  late.groupRunner = null;
  late.people = suppliedPeople ?? (() => []);
  knowledge.permits = (note, scope) => privacy.notePermitted(note, scope);
  knowledge.mayChange = (note, account) => privacy.mayChangeNote(account, note);
  knowledge.owns = (account, botId) => privacy.ownsBot(account, botId);
  const aboutYou = new AboutYou(store);
  aboutYou.privacy = privacy;
  const peopleGraph = new PeopleStore(store, { now: clock });
  const memoryProposals = new MemoryProposals(store, aboutYou, { now: clock });
  const viewSettings = new ViewSettings(store);
  const libraryLinks = createLibraryLinks({ db: store.db, now: clock });
  const pagesConfig = {
    host: pagesHostName(pagesOptions.host ?? process.env.BOTROOM_PAGES_HOST),
    appOrigin: pagesOptions.appOrigin ?? connectionConfig?.origin ?? '',
  };
  const pages = createPages({
    db: store.db,
    directory: join(directory, 'pages'),
    now: clock,
    appOrigin: pagesConfig.appOrigin,
    pagesHost: pagesConfig.host,
    connectionMode: connectionConfig?.mode ?? 'local',
    accountActive: (account) => {
      const known = late.people();
      return known.length === 0 || known.some((person) => person.key === account);
    },
  });
  execution.accountOfRoot = (rootRunId) => requesters.root(rootRunId);
  const accountOf = (chat: Pick<ChatRow, 'id'>) => requesters.root(store.run(chat.id)?.rootRunId);
  const preferences = new Preferences(store);
  const botNames = new BotNames(store, preferences);
  preferences.owns = (account, botId) => privacy.ownsBot(account, botId);
  preferences.ownerOf = (botId) => privacy.botOwner(botId);
  botNames.owns = (account, botId) => privacy.ownsBot(account, botId);
  const attachments = new Attachments(store, join(directory, 'attachments'));
  await attachments.open();
  const piDbPath = join(directory, 'pi.sqlite');
  const repairedPiOwners = repairDanglingPiOwners(piDbPath);
  if (repairedPiOwners.conversations > 0 || repairedPiOwners.tasks > 0) {
    store.log(
      null,
      'pi',
      `Cleared dangling owner references before startup (${repairedPiOwners.conversations} conversations, ${repairedPiOwners.tasks} tasks).`,
    );
  }
  const piStorage = (await openNodeSqliteStorage(piDbPath)) as unknown as PiStorage;
  const attachmentCleanup = setInterval(() => {
    void attachments
      .cleanup()
      .catch(() => store.log(null, 'attachments', 'Private file cleanup requires inspection.'));
  }, 3600_000);
  attachmentCleanup.unref();
  const skills = new NativeSkills(store);
  skills.policy = policy;
  skills.user.policy = policy;
  const skillProposals = new SkillProposals(store, skills.user);
  skills.user.canSeeBot = (account, botId) => privacy.canSeeBot(account, botId);
  skills.accountOfRun = (runId) => (runId ? requesters.run(runId) : WORKSPACE_OWNER);
  await skills.user.bundles.sweep();
  preferences.policy = policy;
  const interactions = new Interactions(store, preferences, policy);
  const resultLinks = new ResultLinks(store.db);
  policy.applyPreference = (change) => preferences.change(change, 'human_exact_review');
  preferences.responsibilityChanged = (botId, revision) => {
    if (invalidateStaleResponsibilityCards(store.db, botId, revision)) policy.changed();
  };
  return {
    store,
    routineScripts,
    watchSources,
    standingActions,
    standingGrants,
    chatOperationReferences,
    messageReactions,
    messageReplies,
    requestDispatches,
    weather,
    currency,
    connections,
    knowledge,
    execution,
    policy,
    requesters,
    privacy,
    groups,
    aboutYou,
    peopleGraph,
    memoryProposals,
    viewSettings,
    libraryLinks,
    pagesConfig,
    pages,
    accountOf,
    preferences,
    botNames,
    attachments,
    piStorage,
    attachmentCleanup,
    skills,
    skillProposals,
    interactions,
    resultLinks,
  };
}

export type StoresStage = Awaited<ReturnType<typeof wireStores>>;
