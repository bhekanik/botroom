import { createHash } from 'node:crypto';
import {
  artifactKey,
  artifactLinks,
  artifactObservations,
  requestedArtifact,
} from '../conversation/index.ts';
import { reviewArtifact } from '../models/index.ts';
import { normalizeLabel } from '../trust/index.ts';
import type { Attachments, PiEntry, Requesters, StopEpochs } from '../conversation/index.ts';
import type { Connectors } from '../connectors/index.ts';
import type { Pages } from '../pages/index.ts';
import type { Privacy } from '../access/index.ts';
import type { MeteredModels, PiModel } from '../models/index.ts';
import type { Policy } from '../policy/index.ts';
import type { Vault } from '../vault/index.ts';
import type { ChatRow, RunRow, Store } from '../store/index.ts';

type Capture = { run: Pick<RunRow, 'id' | 'rootRunId' | 'deadline'>; stopEpoch: number };
type Deps = {
  store: Store;
  requesters: Requesters;
  attachments: Attachments;
  stopEpochs: StopEpochs;
  privacy: Privacy;
  policy: Policy;
  connectors: Connectors;
  pages: Pages;
  metered: MeteredModels;
  vault: Vault;
  resolveReviewModel(
    account: string,
    chat: Pick<ChatRow, 'id'>,
    run: Pick<RunRow, 'id' | 'rootRunId'>,
    assertCurrent: () => void,
  ): Promise<PiModel | null>;
  accountOf(chat: ChatRow): string;
  contextScope(chatId: string): string;
  rawEntries(chatId: string): Promise<PiEntry[]>;
  savedInput(chatId: string, run: Pick<RunRow, 'id' | 'requestId'>): Promise<string | null>;
};
const UNVERIFIED =
  'Not done: the requested artifact is unverified. Reopen it and read its actual contents, then try done again. If it cannot be checked, record ask or blocked and say what is missing.';

export function createArtifactCompletion(deps: Deps) {
  const {
    store,
    requesters,
    attachments,
    stopEpochs,
    privacy,
    policy,
    connectors,
    pages,
    metered,
    resolveReviewModel,
    vault,
    accountOf,
    contextScope,
    rawEntries,
    savedInput,
  } = deps;
  return async function check(
    chat: ChatRow,
    capture: Capture,
    doneWhen: string | null,
    evidence: string | undefined,
    callerSignal?: AbortSignal,
    requestRootRunId = capture.run.rootRunId,
  ) {
    const form = requestedArtifact(doneWhen);
    if (!form) return () => {};
    const { run, stopEpoch } = capture;
    const account = accountOf(chat),
      scope = contextScope(chat.id),
      revision = policy.revision;
    const steering = attachments.steeringVersion(chat.id, run.id);
    const labels = JSON.stringify(store.requestLabels(run.rootRunId));
    let assertSource = () => {};
    const assertCurrent = () => {
      callerSignal?.throwIfAborted();
      const current = store.run(chat.id);
      if (
        !current ||
        current.id !== run.id ||
        current.rootRunId !== run.rootRunId ||
        current.deadline <= Date.now() ||
        (stopEpochs.get(chat.id) ?? 0) !== stopEpoch ||
        contextScope(chat.id) !== scope ||
        policy.revision !== revision ||
        attachments.steeringVersion(chat.id, run.id) !== steering ||
        JSON.stringify(store.requestLabels(run.rootRunId)) !== labels ||
        accountOf(chat) !== account ||
        requesters.recorded(run.rootRunId) !== account ||
        !privacy.ownsBot(account, chat.botId)
      ) {
        throw new Error(
          'The artifact request stopped or changed during verification. Nothing was marked done.',
        );
      }
      assertSource();
    };
    assertCurrent();
    const root = store.db
      .prepare('SELECT * FROM runs WHERE id=? AND chatId=?')
      .get(run.rootRunId, chat.id) as RunRow | undefined;
    if (!root) throw new Error(UNVERIFIED);
    const runIds = (
      store.db
        .prepare('SELECT id FROM runs WHERE rootRunId=? AND chatId=?')
        .all(root.id, chat.id) as { id: string }[]
    ).map((row) => row.id);
    const links = artifactLinks(evidence ?? '');
    const successful = () =>
      form === 'page'
        ? pages.publishedBy(account, chat.botId, runIds)
        : connectors.completedBy(root.id, account, chat.botId);
    const source = store.db.prepare('SELECT * FROM runs WHERE id=?').get(requestRootRunId) as
      | RunRow
      | undefined;
    if (
      !source ||
      requesters.recorded(source.id) !== account ||
      store.chat(source.chatId).botId !== chat.botId
    )
      throw new Error(UNVERIFIED);
    const sourceRuns = (
      store.db
        .prepare('SELECT id FROM runs WHERE rootRunId=? AND chatId=?')
        .all(source.id, source.chatId) as { id: string }[]
    ).map((row) => row.id);
    const sourceState = () =>
      JSON.stringify([
        requesters.recorded(source.id),
        store.chat(source.chatId).botId,
        contextScope(source.chatId),
        store.requestLabels(source.id),
        (
          store.db
            .prepare('SELECT id FROM runs WHERE rootRunId=? AND chatId=?')
            .all(source.id, source.chatId) as { id: string }[]
        ).map((row) => [row.id, attachments.steeringVersion(source.chatId, row.id)]),
      ]);
    const originalState = sourceState();
    assertSource = () => {
      if (sourceState() !== originalState) throw new Error(UNVERIFIED);
    };
    const built = successful().find((item) => links.includes(artifactKey(item.url) ?? ''));
    if (built) {
      if (
        form === 'page' &&
        'bytes' in built &&
        typeof built.bytes === 'number' &&
        built.bytes < 16
      )
        throw new Error(
          'Not done: the published page is empty. Write the requested content and republish before calling done.',
        );
      const fingerprint = JSON.stringify(built);
      return () => {
        assertCurrent();
        if (!successful().some((item) => JSON.stringify(item) === fingerprint))
          throw new Error(UNVERIFIED);
      };
    }
    if (
      normalizeLabel(store.requestLabels(root.id)).confidentiality === 'secret' ||
      normalizeLabel(store.requestLabels(source.id)).confidentiality === 'secret'
    )
      throw new Error(UNVERIFIED);
    const request = await savedInput(source.chatId, source);
    assertCurrent();
    const admitted = store.db
      .prepare('SELECT inputHash FROM input_receipts WHERE runId=? AND chatId=?')
      .get(source.id, source.chatId) as { inputHash: string } | undefined;
    if (!request || admitted?.inputHash !== createHash('sha256').update(request).digest('hex'))
      throw new Error(UNVERIFIED);
    const entries = await rawEntries(chat.id);
    assertCurrent();
    const sourceEntries = source.id === root.id ? entries : await rawEntries(source.chatId);
    assertCurrent();
    const corrections: string[] = [];
    for (const entry of sourceEntries) {
      if (
        entry.kind !== 'botroom.steer' ||
        !entry.data?.runId ||
        !sourceRuns.includes(entry.data.runId)
      )
        continue;
      const receipt = store.db
        .prepare(
          'SELECT requestId FROM steering_receipts WHERE token=? AND rootRunId=? AND account=? AND scope=?',
        )
        .get(entry.data.token ?? '', source.id, account, contextScope(source.chatId)) as
        | { requestId: string }
        | undefined;
      if (
        !receipt ||
        !attachments.matchesInput(
          attachments.acceptedInput(source.chatId, receipt.requestId),
          entry,
        )
      )
        throw new Error(UNVERIFIED);
      const content = entry.model?.[0]?.content;
      const text =
        typeof content === 'string'
          ? content
          : Array.isArray(content) &&
              content.length === 2 &&
              content[0]?.type === 'text' &&
              typeof content[0].text === 'string'
            ? content[0].text
            : null;
      if (typeof text !== 'string') throw new Error(UNVERIFIED);
      corrections.push(text);
    }
    if (!request?.trim() || request.length + corrections.join('\n').length > 32_000)
      throw new Error(UNVERIFIED);
    const observations = artifactObservations(entries, new Set(runIds)).filter((item) =>
      links.includes(item.url),
    );
    const observation = observations.at(-1);
    if (!observation) throw new Error(UNVERIFIED);
    const fingerprint = JSON.stringify(observations);
    const model = await resolveReviewModel(account, chat, run, assertCurrent);
    assertCurrent();
    if (!model) throw new Error(UNVERIFIED);
    const redact = vault.redactor(account);
    const clean = (text: string) => (redact ? redact(text) : text);
    const signal = AbortSignal.any([
      ...(callerSignal ? [callerSignal] : []),
      AbortSignal.timeout(Math.max(1, Math.min(15_000, run.deadline - Date.now()))),
    ]);
    let review;
    try {
      review = await reviewArtifact(
        {
          request: clean(request),
          corrections: corrections.map(clean),
          requirement: clean(doneWhen!),
          url: clean(observation.url),
          contents: clean(observation.text),
        },
        model,
        metered.utility(
          {
            account,
            chatId: chat.id,
            botId: chat.botId,
            runId: run.id,
            valid: () => {
              assertCurrent();
              return true;
            },
          },
          'conversation',
        ),
        signal,
        assertCurrent,
      );
    } catch {
      assertCurrent();
      throw new Error(UNVERIFIED);
    }
    assertCurrent();
    const latest = artifactObservations(await rawEntries(chat.id), new Set(runIds)).filter((item) =>
      links.includes(item.url),
    );
    assertCurrent();
    if (review.decision !== 'verified' || JSON.stringify(latest) !== fingerprint)
      throw new Error(UNVERIFIED);
    return assertCurrent;
  };
}
