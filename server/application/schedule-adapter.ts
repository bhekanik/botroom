import { createScheduleApplication } from './schedules.ts';
import type { ScheduleDependencies } from './schedules.ts';
import { createGuards, denied, notFound } from './application-guards.ts';
import type { GuardPrivacy, GuardRuntime } from './application-guards.ts';
import type { Principal, Privacy } from '../access/index.ts';
import type { Store } from '../store/index.ts';
import { keepScript, normalizeStanding, watchStatus } from '../work/index.ts';
import type {
  Automation,
  ArrivalWatchSpec,
  Schedule,
  ScheduleSpec,
  StandingActions,
  StandingRecord,
  StandingRun,
} from '../work/index.ts';

type ScheduleRuntime = GuardRuntime & {
  store: Pick<Store, 'chat' | 'db' | 'settings'>;
  automation: Automation & { checkArrivalWatch: NonNullable<Automation['checkArrivalWatch']> };
  goalRuns?: { act(account: string, workItemId: string, action: 'stop' | 'raise'): unknown } | null;
  standing: { actions: StandingActions; run: StandingRun };
};
type SchedulePrivacy = GuardPrivacy & Pick<Privacy, 'chatAudience'>;
type ScheduleRow = Omit<Schedule, 'enabled'> & { enabled: number | boolean };
type ProposalRow = { chatId: string; spec: string };
type ChangesRow = { chatId: string; account: string; changes: string };
type EditChange = Parameters<ScheduleDependencies['edit']>[2];
type DeleteChange = Parameters<ScheduleDependencies['remove']>[2];

export function createScheduleApplications({
  runtime,
  privacy,
  assertPrincipal,
}: {
  runtime: ScheduleRuntime;
  privacy: SchedulePrivacy;
  assertPrincipal: ScheduleDependencies['assertPrincipal'];
}) {
  const { chatOf, botOfChat, seeBot, lineage, sendIn, mayWorkIn, effect } = createGuards({
    runtime,
    privacy,
  });
  const automation = runtime.automation;
  const db = runtime.store.db;
  const seen = (principal: Principal, chatId: string) =>
    privacy.canSeeChat(principal.account, chatId);
  const privateMailbox = (principal: Principal, chatId: string) => {
    const audience = privacy.chatAudience(chatId);
    return audience.size === 1 && audience.has(principal.account);
  };
  const view = (principal: Principal, schedule: ScheduleRow) => ({
    ...schedule,
    enabled: schedule.enabled === 1 || schedule.enabled === true,
    runsAsYou: automation.requester(schedule.id) === principal.account,
    ...automation.outcome(schedule.id, principal.account),
    ...(schedule.spec?.type === 'arrival_watch' ? watchStatus(db, schedule.id) : {}),
  });
  const locate = (principal: Principal, id: string) => {
    const row = automation.locate(id);
    if (
      !row ||
      !seen(principal, row.chatId) ||
      (row.type === 'arrival_watch' && automation.requester(id) !== principal.account)
    )
      throw notFound('Schedule');
    return { ...row, runsAs: automation.requester(row.id) };
  };
  const live = (principal: Principal, id: string) => {
    const row = locate(principal, id);
    if (row.deleted) throw notFound('Schedule');
    return row;
  };
  const standingView = (record: StandingRecord) => ({
    id: record.id,
    watchId: record.watchId,
    botId: record.botId,
    tool: record.tool,
    words: record.words,
    undoable: runtime.standing.actions.undoable(record),
    undoneAt: record.undoneAt,
    created: record.created,
  });
  const theirs = () => denied('Only the person who set up this schedule can change it.');

  function applyEdit(principal: Principal, id: string, change: EditChange) {
    if (change.prompt === undefined && change.spec === undefined)
      throw new Error('Send a new prompt, a new schedule, or both.');
    const current = automation.state(id);
    if (!current) throw notFound('Schedule');
    const next = {
      prompt: change.prompt ?? current.prompt,
      spec: change.spec ? keepScript(change.spec, current.spec) : current.spec,
      enabled: current.enabled,
    };
    const now = () =>
      view(
        principal,
        automation.list().find((s) => s.id === id)!,
      );
    if (automation.sameState(id, next))
      return { schedule: now(), changed: false, auditId: null, revision: automation.revision(id) };
    const result = automation.setState(id, next, {
      expectedRevision: change.expectedRevision,
      actor: 'human',
    });
    return { schedule: now(), changed: true, auditId: result.auditId, revision: result.revision };
  }
  function applyDelete(id: string, change: DeleteChange) {
    const found = automation.locate(id)!;
    if (found.deleted) {
      const revision = automation.revision(id);
      return { deleted: true, botId: found.botId, auditId: revision, revision };
    }
    const result = automation.setState(id, null, {
      expectedRevision: change.expectedRevision,
      actor: 'human',
    });
    return {
      deleted: true,
      botId: found.botId,
      auditId: result.auditId,
      revision: result.revision,
    };
  }

  return createScheduleApplication({
    assertPrincipal,
    seeBot,
    list: (principal, botId) => ({
      schedules: automation
        .list()
        .filter(
          (s) =>
            s.botId === botId &&
            seen(principal, s.chatId) &&
            (s.spec.type !== 'arrival_watch' || automation.requester(s.id) === principal.account),
        )
        .map((s) => view(principal, s)),
      proposals: automation
        .proposals()
        .filter(
          (p) =>
            botOfChat(p.chatId) === botId &&
            seen(principal, p.chatId) &&
            (p.spec.type !== 'arrival_watch' || privateMailbox(principal, p.chatId)),
        )
        .map((p) => ({ ...p, occurrences: automation.preview(p.spec) })),
      changes: automation
        .changeProposals(null, { pending: true })
        .filter(
          (row) =>
            row.botId === botId &&
            seen(principal, row.chatId) &&
            (row.account === principal.account ||
              !row.changes.some(
                (change) =>
                  change.before?.spec?.type === 'arrival_watch' ||
                  change.after?.spec?.type === 'arrival_watch',
              )),
        )
        .map(({ account, ...row }) => ({ ...row, canDecide: account === principal.account })),
    }),
    preview: (_principal, spec) => {
      effect('inspect', undefined, ['owner']);
      return { occurrences: automation.preview(spec as ScheduleSpec) };
    },
    create: (principal, chatId, { prompt, spec, requestId }) => {
      const chat = chatOf(principal, chatId);
      sendIn(principal, chatId);
      effect('schedule', undefined, lineage(chat));
      const { schedule, replayed } = automation.createOnce(
        { chatId, prompt, spec },
        { reviewed: true, account: principal.account, arrivalProposal: true },
        requestId,
      );
      return { schedule: view(principal, schedule), replayed };
    },
    enable: (principal, id, enabled) => {
      const row = live(principal, id);
      if (enabled) mayWorkIn(principal, row.chatId);
      if (enabled && row.type === 'arrival_watch')
        automation.checkArrivalWatch(
          row.chatId,
          automation.state(id)!.spec as ArrivalWatchSpec,
          principal.account,
          id,
        );
      return view(principal, automation.setEnabled(id, enabled)!);
    },
    run: (principal, id, { operationId }) => {
      const row = live(principal, id);
      mayWorkIn(principal, row.chatId);
      if (row.runsAs !== principal.account)
        throw denied('Only the person who set up this schedule can run it now.');
      effect('schedule', undefined, ['owner']);
      return automation.runOnce(id, operationId);
    },
    snooze: (principal, id, minutes) => {
      const row = live(principal, id);
      mayWorkIn(principal, row.chatId);
      if (row.runsAs !== principal.account) throw theirs();
      effect('schedule', undefined, ['owner']);
      const updated = automation.snooze(id, minutes);
      if (!updated) throw notFound('Schedule');
      return view(principal, updated);
    },
    skipNext: (principal, id) => {
      const row = live(principal, id);
      mayWorkIn(principal, row.chatId);
      if (row.runsAs !== principal.account) throw theirs();
      effect('schedule', undefined, ['owner']);
      const updated = automation.skipNext(id);
      if (!updated) throw notFound('Schedule');
      return view(principal, updated);
    },
    edit: (principal, id, change) => {
      const row = live(principal, id);
      mayWorkIn(principal, row.chatId);
      if (row.runsAs !== principal.account) throw theirs();
      effect('schedule', undefined, ['owner']);
      return applyEdit(principal, id, change);
    },
    remove: (principal, id, change) => {
      const row = locate(principal, id);
      if (row.runsAs !== principal.account && !privacy.ownsBot(principal.account, row.botId))
        throw theirs();
      effect('authority_reduction', undefined, ['owner']);
      return applyDelete(id, change);
    },
    setStanding: (principal, id, change) => {
      const row = live(principal, id);
      mayWorkIn(principal, row.chatId);
      if (row.runsAs !== principal.account) throw theirs();
      if (row.type !== 'arrival_watch') throw notFound('Watch');
      effect('human_decision', undefined, ['owner']);
      const current = automation.state(id)!;
      const { standing: _before, ...rest } = current.spec as ArrivalWatchSpec;
      const standing = normalizeStanding(change.standing, rest.source);
      const next = {
        prompt: current.prompt,
        spec: standing.length ? { ...rest, standing } : rest,
        enabled: current.enabled,
      };
      const shown = () =>
        view(
          principal,
          automation.list().find((s) => s.id === id)!,
        );
      if (automation.sameState(id, next))
        return { schedule: shown(), changed: false, revision: automation.revision(id) };
      if (standing.length)
        automation.checkArrivalWatch(
          row.chatId,
          next.spec as ArrivalWatchSpec,
          principal.account,
          id,
        );
      const result = automation.setState(id, next, {
        expectedRevision: change.expectedRevision,
        actor: 'human',
        standing: true,
      });
      return { schedule: shown(), changed: true, revision: result.revision };
    },
    undoStanding: async (principal, actionId) => {
      const record = runtime.standing.actions.get(actionId);
      if (!record || record.account !== principal.account) throw notFound('Standing action');
      effect('human_decision', undefined, ['owner']);
      return { action: standingView(await runtime.standing.run.undo(principal.account, actionId)) };
    },
    actOnGoal: (principal, workItemId, action) => {
      if (!runtime.goalRuns) throw notFound('Goal');
      effect(action === 'stop' ? 'authority_reduction' : 'human_decision', undefined, ['owner']);
      return runtime.goalRuns.act(principal.account, workItemId, action);
    },
    decideProposal: (principal, id, approved) => {
      const proposal = db
          .prepare('SELECT chatId,spec FROM schedule_proposals WHERE id=?')
          .get(id) as ProposalRow | undefined,
        chatId = proposal?.chatId;
      if (
        !chatId ||
        !seen(principal, chatId) ||
        (JSON.parse(proposal.spec).type === 'arrival_watch' && !privateMailbox(principal, chatId))
      )
        throw notFound('Schedule proposal');
      if (approved) mayWorkIn(principal, chatId);
      effect('human_decision', undefined, ['owner']);
      const result = automation.decide(id, approved, principal.account);
      return {
        schedule: result.schedule ? view(principal, result.schedule) : null,
        approved: result.approved,
      };
    },
    decideChanges: (principal, id, approved) => {
      const row = db
        .prepare('SELECT chatId,account,changes FROM schedule_changes WHERE id=?')
        .get(id) as ChangesRow | undefined;
      if (!row || !seen(principal, row.chatId)) throw notFound('Schedule changes');
      if (row.account !== principal.account)
        throw denied('Only the person these schedules run as can decide this.');
      if (approved)
        for (const change of JSON.parse(row.changes)) {
          const found = automation.locate(change.scheduleId);
          if (found) mayWorkIn(principal, locate(principal, found.id).chatId);
        }
      effect('human_decision', undefined, ['owner']);
      const { account: _owner, ...result } = automation.decideChanges({
        id,
        approved,
        account: principal.account,
      });
      return result;
    },
  });
}
