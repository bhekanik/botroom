import type { DatabaseSync } from 'node:sqlite';
import { ComputerManager, mountedHomeOf } from './manager.ts';
import type {
  ComputerAction,
  ComputerConfig,
  ComputerProvider,
  ComputerRecord,
  Lease,
} from './manager.ts';
import type { HomeClearInput } from './home-clears.ts';
import type { HomeLabel } from './home-labels.ts';
import type { ComputerAuditEntry } from './computer-access.ts';
import type { Store } from '../store/index.ts';
import type { CostBudgets, Costs } from '../spend/index.ts';
import { ComputerHomeLabels } from './home-labels.ts';
import { CLEAN_LABEL, normalizeLabel, savedConfidentiality } from '../trust/index.ts';
import { E2BProvider } from './e2b.ts';
import { PrivateRanges } from './private-ranges.ts';
import { ComputerStills } from './stills.ts';
import * as actionLog from './cloud-action-log.ts';
import { initializeActionLog } from './action-log.ts';
import * as audit from './cloud-audit.ts';
import * as billing from './cloud-billing.ts';
import { computerNeeded } from './cloud-bindings.ts';
import type { BindingRow, CloudPolicy, CloudVault } from './cloud-bindings.ts';
import * as steps from './cloud-steps.ts';
import * as views from './cloud-views.ts';
import { personView } from './person-view.ts';
import * as fill from './secret-fill.ts';
import * as autoFill from './credential-autofill.ts';

export { computerNeeded, controllerMatches } from './cloud-bindings.ts';
export type { BotComputerView } from './cloud-views.ts';
export { plainReason, profileForNeeds } from './lease-words.ts';
export { SECRET_FILL_STEPS, runSecretFill } from './secret-fill.ts';
export type { SecretFillContext, SecretFillRefusal, SecretFillStep } from './secret-fill.ts';

function cloudBotIds(list: string[] | null = []): string[] {
  const ids = (list || []).filter((id) => id !== '*');
  if (ids.length !== (list || []).length)
    console.warn(
      'BOTROOM_CLOUD_BOTS: "*" is not accepted and was ignored; list bot ids instead (D-548).',
    );
  return ids;
}

type CloudOptions = {
  config?: ComputerConfig;
  provider?: ComputerProvider | null;
  isTask?: (chatId: string, rootRunId: string) => boolean;
};
type Rest<F> = F extends (first: Cloud, ...rest: infer R) => unknown ? R : never;

export class Cloud {
  declare bindWork?: (jobId: string, created: boolean) => void;
  declare assertWork?: (jobId: string) => void;
  declare isTask: (chatId: string, rootRunId: string) => boolean;
  declare store: Store;
  declare db: DatabaseSync;
  declare allowedBots: string[];
  declare privateRanges: PrivateRanges;
  declare stills: ComputerStills;
  declare homeLabels: ComputerHomeLabels;
  declare labelledHomeLeases: WeakMap<Lease, string | null | undefined>;
  declare manager: ComputerManager;
  declare policy?: CloudPolicy;
  declare secrets?: CloudVault;
  declare hostNames?: () => { id: string; name: string }[];
  declare onHandBack?: (info: {
    chatId: string;
    account: string;
    jobId: string;
    needsHuman: boolean;
  }) => void;
  declare onStateChange?: (chatId: string, botId: string | null) => void;

  constructor(store: Store, { config = {}, provider, isTask = () => false }: CloudOptions = {}) {
    this.isTask = isTask;
    this.store = store;
    this.db = store.db;
    this.allowedBots = cloudBotIds(config.allowedBots);
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS cloud_bindings (id TEXT PRIMARY KEY,requestKey TEXT UNIQUE NOT NULL,chatId TEXT NOT NULL,
      botId TEXT NOT NULL,rootId TEXT NOT NULL,lease TEXT,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS cloud_checkpoint_approvals (id TEXT PRIMARY KEY,computerId TEXT NOT NULL,jobId TEXT NOT NULL,generation INTEGER NOT NULL,expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS cloud_cancelled_roots (rootId TEXT PRIMARY KEY);`);
    if (
      !this.db
        .prepare('PRAGMA table_info(cloud_bindings)')
        .all()
        .some((c) => c.name === 'owner')
    )
      this.db.exec('ALTER TABLE cloud_bindings ADD COLUMN owner INTEGER NOT NULL DEFAULT 0');
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS cloud_binding_requesters (id TEXT PRIMARY KEY, account TEXT NOT NULL)',
    );
    initializeActionLog(this.db);
    this.privateRanges = new PrivateRanges(this.db);
    this.stills = new ComputerStills();
    this.homeLabels = new ComputerHomeLabels(this.db);
    this.labelledHomeLeases = new WeakMap();
    this.manager = new ComputerManager({
      db: this.db,
      provider:
        provider ||
        new E2BProvider({ apiKey: config.apiKey, template: config.template || 'desktop' }),
      config,
      accountOf: (jobId) => this.accountOf(jobId),
      privateRangeFor: (botId) => this.privateRanges.live(botId),
      awaiting: (jobId) => this.policy?.awaitsPersonOnComputer(jobId) === true,
      inUse: (jobId) => this.needed(jobId),
      onHomeReady: (computer, fresh) => this.homeLabels.ensure(this.homeKey(computer), fresh),
      onLease: (computer, jobId) => {
        const binding = this.db
          .prepare('SELECT chatId FROM cloud_bindings WHERE id=?')
          .get(jobId) as Pick<BindingRow, 'chatId'> | undefined;
        const root = binding ? this.store.run(binding.chatId)?.rootRunId : null;
        this.labelHome(
          computer,
          jobId,
          CLEAN_LABEL,
          this.labelledHomeLeases.get(computer.lease) !== root,
        );
        this.labelledHomeLeases.set(computer.lease, root);
      },
      onHomeCleared: (homes) => this.homeLabels.cleared(homes),
      onHomeDeletion: ({ hostId, state, reason }) => this.auditHomeDeletion(hostId, state, reason),
      onSandboxRefused: (event) => this.auditSandboxRefused(event),
      onImageRecreated: (event) => {
        this.stills.dropBot(event.botId);
        this.auditImageRecreated(event);
      },
      onActed: (event) => this.noteActed(event),
      onControl: (event) => this.auditControl(event),
      onActionOpen: (event) => this.noteActionOpen(event),
      onActionClose: (id, end) => this.noteActionClose(id, end),
      authorize: (jobId, operation) => {
        this.assertWork?.(jobId);
        const binding = this.db
          .prepare('SELECT chatId,botId,rootId,owner FROM cloud_bindings WHERE id=?')
          .get(jobId) as Pick<BindingRow, 'chatId' | 'botId' | 'rootId' | 'owner'> | undefined;
        if (!binding) throw new Error('Cloud authorization binding missing.');
        if (
          this.db.prepare('SELECT 1 FROM cloud_cancelled_roots WHERE rootId=?').get(binding.rootId)
        )
          throw new Error('Cloud request was cancelled by Stop.');
        const requester =
          (
            this.db
              .prepare('SELECT account FROM cloud_binding_requesters WHERE id=?')
              .get(jobId) as { account: string } | undefined
          )?.account ?? 'owner';
        this.requireHosts(requester);
        const owner = this.ownerOf(binding.botId);
        if (owner && owner !== requester)
          throw new Error('This computer belongs to another account.');
        if (
          !binding.owner &&
          ![...this.store.chat(binding.chatId).lineage, binding.botId].every((id) =>
            this.admits(id),
          )
        )
          throw new Error('Cloud computers are not authorized for this bot.');
        if (!this.policy) return;
        const chat = this.store.chat(binding.chatId);
        const result = this.policy.decide({ action: 'cloud', resource: `cloud_${operation}` }, [
          ...chat.lineage,
          chat.botId,
        ]);
        if (result.decision !== 'allow')
          throw new Error(`Cloud policy ${result.decision}: ${result.reason}`);
      },
      onUsage: (usage) => this.recordUsage(usage),
      usage: (request) => this.monthUsage(request),
      admit: (request) => this.admit(request),
      approveCheckpoint: async (id, context) => {
        const approval = this.db
          .prepare('SELECT * FROM cloud_checkpoint_approvals WHERE id=? AND used=0 AND expires>?')
          .get(id, Date.now()) as
          | { computerId: string; jobId: string; generation: number }
          | undefined;
        if (
          !approval ||
          approval.computerId !== context.computerId ||
          approval.jobId !== context.jobId ||
          approval.generation !== context.generation
        )
          return false;
        this.db.prepare('UPDATE cloud_checkpoint_approvals SET used=1 WHERE id=?').run(id);
        return { cloneSafe: true, identityFree: true, quiescent: true, sensitive: false };
      },
    });
    this.migrateToBots();
  }
  migrateToBots(): void {
    const data = this.manager.data;
    let changed = false;
    for (const c of data.computers) {
      if (c.botId !== undefined) continue;
      const botId =
        c.role === 'primary' && c.jobId
          ? ((
              this.db.prepare('SELECT botId FROM cloud_bindings WHERE id=?').get(c.jobId) as
                | Pick<BindingRow, 'botId'>
                | undefined
            )?.botId ?? null)
          : null;
      c.botId = botId;
      changed = true;
      if (botId && c.jobId && data.jobs[c.jobId] && data.jobs[c.jobId]!.botId === undefined)
        data.jobs[c.jobId]!.botId = botId;
      for (const cp of data.checkpoints)
        if (cp.sourceId === c.id && cp.botId === undefined) cp.botId = botId;
    }
    if (changed) this.manager.save();
  }
  ownerOf: (botId: string) => string | null = () => null;
  homeKey(computer: Pick<ComputerRecord, 'id' | 'botId' | 'profile' | 'home'>): string {
    return mountedHomeOf(this.manager.data.workspaceId, computer.botId ?? computer.id, computer);
  }
  labelHome(
    computer: Pick<ComputerRecord, 'id' | 'botId' | 'profile' | 'home'>,
    jobId: string,
    extra: HomeLabel = CLEAN_LABEL,
    inherit = true,
  ): HomeLabel {
    const binding = this.db.prepare('SELECT chatId FROM cloud_bindings WHERE id=?').get(jobId) as
      | Pick<BindingRow, 'chatId'>
      | undefined;
    const run = binding ? this.store.run(binding.chatId) : null;
    const writer = this.store.requestLabels(run?.rootRunId) ?? CLEAN_LABEL;
    this.homeLabels.join(this.homeKey(computer), {
      ...writer,
      confidentiality: savedConfidentiality(normalizeLabel(writer).confidentiality),
    });
    const joined = this.homeLabels.join(this.homeKey(computer), extra);
    if (
      inherit &&
      run &&
      (joined.integrity === 'untrusted' || joined.confidentiality !== 'public')
    ) {
      this.store.markLabels(run.rootRunId, {
        ...joined,
        sources: [{ kind: 'computer', id: computer.id, name: 'Bot computer home' }],
      });
    }
    return joined;
  }
  admits(botId: string): boolean {
    return !!this.ownerOf(botId) || this.allowedBots.includes(botId);
  }
  needed(jobId: string): boolean {
    return computerNeeded(this.db, jobId);
  }
  costs: Costs | null = null;
  budgets: CostBudgets | null = null;
  periodStart: () => number = () => 0;
  accountOfRoot: (rootId: string) => string = () => 'owner';
  costFault: (error: unknown) => void = () => {};
  get billing() {
    return this.manager.provider.billing ?? null;
  }
  accountOf(...args: Rest<typeof billing.accountOf>) {
    return billing.accountOf(this, ...args);
  }
  monthUsage(...args: Rest<typeof billing.monthUsage>) {
    return billing.monthUsage(this, ...args);
  }
  monthSeconds(...args: Rest<typeof billing.monthSeconds>) {
    return billing.monthSeconds(this, ...args);
  }
  botMonthSeconds(...args: Rest<typeof billing.botMonthSeconds>) {
    return billing.botMonthSeconds(this, ...args);
  }
  recordUsage(...args: Rest<typeof billing.recordUsage>) {
    return billing.recordUsage(this, ...args);
  }
  admit(...args: Rest<typeof billing.admit>) {
    return billing.admit(this, ...args);
  }
  pendingMicros(...args: Rest<typeof billing.pendingMicros>) {
    return billing.pendingMicros(this, ...args);
  }
  hostsAllowed: (account: string) => boolean = () => true;
  hostsRefusal =
    'Bot computers here run on a computer another account added, so they aren’t available to this request.';
  requireHosts(account: string): void {
    if (!this.hostsAllowed(account)) throw new Error(this.hostsRefusal);
  }
  acquire(...args: Rest<typeof steps.acquire>) {
    return steps.acquire(this, ...args);
  }
  renewTask(...args: Rest<typeof steps.renewTask>) {
    return steps.renewTask(this, ...args);
  }
  binding(...args: Rest<typeof steps.binding>) {
    return steps.binding(this, ...args);
  }
  lease(...args: Rest<typeof steps.lease>) {
    return steps.lease(this, ...args);
  }
  authorize(...args: Rest<typeof steps.authorize>) {
    return steps.authorize(this, ...args);
  }
  readFile(...args: Rest<typeof steps.readFile>) {
    return steps.readFile(this, ...args);
  }
  placeFile(...args: Rest<typeof steps.placeFile>) {
    return steps.placeFile(this, ...args);
  }
  act(...args: Rest<typeof steps.act>) {
    return steps.act(this, ...args);
  }
  whileBotControls<Result>(validated: ComputerAction, run: () => Result | Promise<Result>) {
    return steps.whileBotControls(this, validated, run);
  }
  controlError(...args: Rest<typeof steps.controlError>) {
    return steps.controlError(this, ...args);
  }
  takeover(...args: Rest<typeof steps.takeover>) {
    return steps.takeover(this, ...args);
  }
  handback(...args: Rest<typeof steps.handback>) {
    return steps.handback(this, ...args);
  }
  requestTakeover(...args: Rest<typeof steps.requestTakeover>) {
    return steps.requestTakeover(this, ...args);
  }
  dismissTakeover(...args: Rest<typeof steps.dismissTakeover>) {
    return steps.dismissTakeover(this, ...args);
  }
  clearNeedsHumanForChat(...args: Rest<typeof steps.clearNeedsHumanForChat>) {
    return steps.clearNeedsHumanForChat(this, ...args);
  }
  runCredentialAutoFill(...args: Rest<typeof autoFill.runCredentialAutoFill>) {
    return autoFill.runCredentialAutoFill(this, ...args);
  }
  controlledLease(...args: Rest<typeof steps.controlledLease>) {
    return steps.controlledLease(this, ...args);
  }
  knows(...args: Rest<typeof steps.knows>) {
    return steps.knows(this, ...args);
  }
  reach(...args: Rest<typeof steps.reach>) {
    return steps.reach(this, ...args);
  }
  publicComputer(...args: Rest<typeof steps.publicComputer>) {
    return steps.publicComputer(this, ...args);
  }
  pageState(...args: Rest<typeof steps.pageState>) {
    return steps.pageState(this, ...args);
  }
  secretFill(...args: Rest<typeof fill.secretFill>) {
    return fill.secretFill(this, ...args);
  }
  release(...args: Rest<typeof steps.release>) {
    return steps.release(this, ...args);
  }
  hasNewBinding(chatId: string, since: number): boolean {
    const bindings = this.db
      .prepare(
        'SELECT id,rootId FROM cloud_bindings WHERE chatId=? AND owner=1 AND created>=? AND rootId NOT IN (SELECT rootId FROM cloud_cancelled_roots)',
      )
      .all(chatId, since) as Pick<BindingRow, 'id' | 'rootId'>[];
    const closed = new Set(['completed', 'failed', 'cancelled']);
    return bindings.some(({ id, rootId }) => {
      const job = this.manager.data.jobs[id];
      if (!job || !closed.has(job.status)) return true;
      return this.manager.data.computers.some(
        (computer) =>
          (computer.jobId === id ||
            computer.lease?.jobId === id ||
            computer.rootId === rootId ||
            computer.lease?.rootId === rootId) &&
          (computer.state !== 'paused' ||
            !!computer.lease ||
            !!computer.control ||
            !!computer.actionPending),
      );
    });
  }

  cancelChat(...args: Rest<typeof steps.cancelChat>) {
    return steps.cancelChat(this, ...args);
  }
  revokePolicy(...args: Rest<typeof steps.revokePolicy>) {
    return steps.revokePolicy(this, ...args);
  }
  requireBotOwner(botId: unknown, account: string): asserts botId is string {
    if (
      typeof botId !== 'string' ||
      !botId ||
      botId in Object.prototype ||
      !this.store.db.prepare('SELECT 1 FROM bots WHERE id=?').get(botId)
    )
      throw new Error('Bot not found.');
    if ((this.ownerOf(botId) ?? 'owner') !== account)
      throw new Error('Only this bot’s owner can manage its computer.');
  }
  async stopBot({ botId, account = 'owner' }: { botId: string; account?: string }) {
    this.requireBotOwner(botId, account);
    return this.manager.stopBot(botId);
  }
  clearHomes({
    botId,
    account = 'owner',
    operationId,
  }: Omit<HomeClearInput, 'account'> & { account?: string }) {
    this.requireBotOwner(botId, account);
    return this.manager.clearHomes({ botId, account, operationId });
  }
  async setPrivateRange({
    botId,
    account = 'owner',
    cidr,
    reason,
    expiresAt,
    remove = false,
  }: {
    botId: string;
    account?: string;
    cidr?: unknown;
    reason?: unknown;
    expiresAt: number;
    remove?: boolean;
  }) {
    this.requireBotOwner(botId, account);
    const range = remove
      ? this.privateRanges.remove({ botId })
      : this.privateRanges.set({ botId, cidr, reason, expiresAt, account });
    await this.refreshEgress();
    return { privateRange: range };
  }
  refreshEgress() {
    return this.manager.refreshEgress();
  }
  forgetBot(botId: string) {
    this.stills.dropBot(botId);
    return this.manager.forgetBot(botId);
  }
  noteActionOpen(...args: Rest<typeof actionLog.noteActionOpen>) {
    return actionLog.noteActionOpen(this, ...args);
  }
  noteActionClose(...args: Rest<typeof actionLog.noteActionClose>) {
    return actionLog.noteActionClose(this, ...args);
  }
  actionsOfBot(...args: Rest<typeof actionLog.actionsOfBot>) {
    return actionLog.actionsOfBot(this, ...args);
  }
  actionsCrossing(...args: Rest<typeof actionLog.actionsCrossing>) {
    return actionLog.actionsCrossing(this, ...args);
  }
  noteActed(...args: Rest<typeof views.noteActed>) {
    return views.noteActed(this, ...args);
  }
  stillFor(...args: Rest<typeof views.stillFor>) {
    return views.stillFor(this, ...args);
  }
  auditHomeDeletion(...args: Rest<typeof audit.auditHomeDeletion>) {
    return audit.auditHomeDeletion(this, ...args);
  }
  computerAudit: ((entry: ComputerAuditEntry) => void) | null = null;
  auditImageRecreated(...args: Rest<typeof audit.auditImageRecreated>) {
    return audit.auditImageRecreated(this, ...args);
  }
  auditControl(...args: Rest<typeof audit.auditControl>) {
    return audit.auditControl(this, ...args);
  }
  auditSandboxRefused(...args: Rest<typeof audit.auditSandboxRefused>) {
    return audit.auditSandboxRefused(this, ...args);
  }
  botComputers(...args: Rest<typeof views.botComputers>) {
    return views.botComputers(this, ...args);
  }
  status(...args: Rest<typeof views.status>) {
    return views.status(this, ...args);
  }
  stillOf(...args: Rest<typeof views.stillOf>) {
    return views.stillOf(this, ...args);
  }
  personView(...args: Rest<typeof personView>) {
    return personView(this, ...args);
  }
  liveJobs(...args: Rest<typeof views.liveJobs>) {
    return views.liveJobs(this, ...args);
  }
  close() {
    return this.manager.close();
  }
}
