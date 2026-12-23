import { act, render, screen } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { CardMotion } from '@/decision-cards';
import { SETTLE_MS, useCardSpace, useSettlingTail } from '@/decision-cards/card-motion-state';
import type { Row } from '@/transcript';

function Pending() {
  const space = useCardSpace();
  useLayoutEffect(() => space?.settle, [space]);
  return <div data-height="120">Run once</div>;
}

const approval: Row = { kind: 'card', key: 'approval-1', card: { kind: 'approval', id: '1' } };

function Transcript({ phase }: { phase: 'pending' | 'settled' | 'gone' }) {
  const { tail, exitKeys, finishExit } = useSettlingTail(
    'here',
    { history: [], tail: phase === 'gone' ? [] : [approval] },
    new Set(phase === 'gone' ? [approval.key] : []),
  );
  return (
    <div id="transcript" data-transcript-chat-id="here">
      {tail.map(({ key }) => (
        <CardMotion
          key={key}
          fresh={false}
          follow={() => {}}
          onExit={exitKeys.has(key) ? () => finishExit(key) : undefined}
        >
          {phase === 'pending' ? <Pending /> : <div data-height="30">You allowed</div>}
        </CardMotion>
      ))}
      <p>Next message</p>
    </div>
  );
}

const animate = vi.fn(function (
  this: Element,
  _frames: Keyframe[],
  _options: KeyframeAnimationOptions,
) {
  let complete!: () => void;
  const finished = new Promise<void>((resolve) => {
    complete = resolve;
  });
  return {
    cancel: vi.fn(),
    target: this,
    currentTime: 0,
    playState: 'running',
    finished,
    finish() {
      this.playState = 'finished';
      complete();
    },
  };
});

beforeEach(() => {
  animate.mockClear();
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const height = Number(this.querySelector<HTMLElement>('[data-height]')?.dataset.height ?? 0);
    return new DOMRect(0, 0, 100, height);
  });
});

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, 'animate');
  document.documentElement.classList.remove('reduce-motion');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('an approved card remains visible while settlement collapses its space, then leaves the view', async () => {
  const { rerender } = render(<Transcript phase="pending" />);
  await act(async () => rerender(<Transcript phase="settled" />));
  const [move, receipt] = animate.mock.results.map(({ value }) => value);
  expect(move.target).toBe(screen.getByText('Next message'));
  expect(animate.mock.calls[0]?.[1].duration).toBe(SETTLE_MS);
  expect(animate.mock.calls[1]?.[1].duration).toBe(SETTLE_MS);

  receipt.currentTime = 40;
  await act(async () => rerender(<Transcript phase="gone" />));
  expect(screen.getByText('You allowed')).toBeTruthy();
  expect(move.cancel).not.toHaveBeenCalled();
  expect(receipt.cancel).not.toHaveBeenCalled();
  expect(animate).toHaveBeenLastCalledWith(
    [{ clipPath: 'inset(0)' }, { clipPath: 'inset(0 0 100% 0)' }],
    expect.objectContaining({ duration: 200, fill: 'forwards' }),
  );
  expect(animate.mock.calls[2]).toEqual([
    [{ translate: '0 30px' }, { translate: '0 0' }],
    expect.objectContaining({ duration: 200, composite: 'add' }),
  ]);
  await act(async () => {
    for (const { value } of animate.mock.results) value.finish();
  });
  expect(screen.queryByText('You allowed')).toBeNull();
  expect(receipt.cancel).not.toHaveBeenCalled();
});

test.each(['app', 'OS'])('%s Reduce Motion skips settlement and removal motion', async (mode) => {
  document.documentElement.classList.toggle('reduce-motion', mode === 'app');
  vi.stubGlobal('matchMedia', () => ({ matches: mode === 'OS' }));
  const { rerender } = render(<Transcript phase="pending" />);
  await act(async () => rerender(<Transcript phase="settled" />));
  await act(async () => rerender(<Transcript phase="gone" />));
  expect(animate).not.toHaveBeenCalled();
});

const earlier: Row = {
  kind: 'bot',
  key: 'bot-1',
  text: 'Earlier',
  date: null,
  receivedId: null,
  runStart: false,
};
const later: Row = {
  kind: 'bot',
  key: 'bot-2',
  text: 'Later message',
  date: null,
  receivedId: null,
  runStart: false,
};

function SplitTranscript({
  split,
  allowed,
  settled,
}: {
  split: { history: Row[]; tail: Row[] };
  allowed: ReadonlySet<string>;
  settled: boolean;
}) {
  const { history, tail, exitKeys, exitStarts, exitClips, noteSettle, noteExitClip, finishExit } =
    useSettlingTail('here', split, allowed);
  const renderRow = (row: Row) =>
    row.kind === 'card' ? (
      <CardMotion
        key={row.key}
        exitStartedAt={exitStarts.get(row.key)}
        exitClipPct={exitClips.get(row.key)}
        onSettleStart={(startedAt) => noteSettle(row.key, startedAt)}
        onExitClip={(readClip) => noteExitClip(row.key, readClip)}
        fresh={false}
        follow={() => {}}
        onExit={exitKeys.has(row.key) ? () => finishExit(row.key) : undefined}
      >
        {settled ? <div data-height="30">You allowed</div> : <Pending />}
      </CardMotion>
    ) : (
      <div key={row.key} data-row-key={row.key} tabIndex={0}>
        {row.kind === 'bot' ? row.text : row.key}
      </div>
    );
  return (
    <div id="transcript" data-transcript-chat-id="here">
      <div data-history>{history.map(renderRow)}</div>
      <div data-tail>{tail.map(renderRow)}</div>
    </div>
  );
}

test('approving a tail card as a later message arrives keeps the later message mounted and focused', async () => {
  const { rerender } = render(
    <SplitTranscript
      split={{ history: [earlier], tail: [approval] }}
      allowed={new Set()}
      settled={false}
    />,
  );
  await act(async () =>
    rerender(
      <SplitTranscript
        split={{ history: [earlier, later], tail: [] }}
        allowed={new Set([approval.key])}
        settled={true}
      />,
    ),
  );
  const laterNode = screen.getByText('Later message');
  const receiptNode = screen.getByText('You allowed');
  expect(
    receiptNode.compareDocumentPosition(laterNode) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  laterNode.focus();
  expect(document.activeElement).toBe(laterNode);

  await act(async () => {
    for (const { value } of animate.mock.results) value.finish();
  });
  expect(screen.queryByText('You allowed')).toBeNull();
  expect(screen.getByText('Later message')).toBe(laterNode);
  expect(document.activeElement).toBe(laterNode);
});

test('a pending card moved to history by a later message renders cleanly in chronological order without looping', async () => {
  const { rerender } = render(
    <SplitTranscript
      split={{ history: [earlier], tail: [approval] }}
      allowed={new Set()}
      settled={false}
    />,
  );
  await act(async () =>
    rerender(
      <SplitTranscript
        split={{ history: [earlier, approval, later], tail: [] }}
        allowed={new Set()}
        settled={false}
      />,
    ),
  );
  const cardNode = screen.getByText('Run once');
  const laterNode = screen.getByText('Later message');
  expect(
    cardNode.compareDocumentPosition(laterNode) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

test('an approved card stays above a bot reply even when an older denied card remains in the tail', async () => {
  const denied: Row = { kind: 'card', key: 'approval-0', card: { kind: 'approval', id: '0' } };
  const { rerender } = render(
    <SplitTranscript
      split={{ history: [earlier], tail: [denied, approval] }}
      allowed={new Set()}
      settled={false}
    />,
  );
  await act(async () =>
    rerender(
      <SplitTranscript
        split={{ history: [earlier, later], tail: [denied] }}
        allowed={new Set([approval.key])}
        settled={true}
      />,
    ),
  );
  const laterNode = screen.getByText('Later message');
  const receipts = screen.getAllByText('You allowed');
  const historyReceipt = receipts[0]!;
  expect(
    historyReceipt.compareDocumentPosition(laterNode) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

test('a scheduled result arriving mid-exit promotes the exiting tail card above it with only the remaining settle deadline', async () => {
  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const { rerender } = render(
    <SplitTranscript
      split={{ history: [earlier], tail: [approval] }}
      allowed={new Set()}
      settled={false}
    />,
  );
  await act(async () =>
    rerender(
      <SplitTranscript
        split={{ history: [earlier], tail: [approval] }}
        allowed={new Set()}
        settled={true}
      />,
    ),
  );
  const [receipt] = animate.mock.results.map(({ value }) => value);
  expect(receipt).toBeTruthy();
  receipt.currentTime = 180;

  now = 1180;
  await act(async () =>
    rerender(
      <SplitTranscript
        split={{ history: [earlier], tail: [] }}
        allowed={new Set([approval.key])}
        settled={true}
      />,
    ),
  );
  expect(screen.getByText('You allowed')).toBeTruthy();

  now = 1210;
  animate.mockClear();
  await act(async () =>
    rerender(
      <SplitTranscript
        split={{ history: [earlier, later], tail: [] }}
        allowed={new Set([approval.key])}
        settled={true}
      />,
    ),
  );
  const laterNode = screen.getByText('Later message');
  const receiptNode = screen.getByText('You allowed');
  expect(
    receiptNode.compareDocumentPosition(laterNode) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(animate).toHaveBeenLastCalledWith(
    [{ clipPath: 'inset(0 0 50% 0)' }, { clipPath: 'inset(0 0 100% 0)' }],
    expect.objectContaining({ duration: SETTLE_MS - 210, fill: 'forwards' }),
  );
  expect(receiptNode.parentElement?.style.clipPath).toBe('inset(0px 0px 50%)');
  laterNode.focus();
  await act(async () => {
    for (const { value } of animate.mock.results) value.finish();
  });
  expect(screen.queryByText('You allowed')).toBeNull();
  expect(document.activeElement).toBe(laterNode);
});

test('overlapping tail exits keep the second receipt below an older denied card when the first exit finishes', async () => {
  const denied: Row = { kind: 'card', key: 'approval-0', card: { kind: 'approval', id: '0' } };
  const second: Row = { kind: 'card', key: 'approval-2', card: { kind: 'approval', id: '2' } };
  function Overlapping({ tail, allowed }: { tail: Row[]; allowed: ReadonlySet<string> }) {
    const {
      tail: shown,
      exitKeys,
      finishExit,
    } = useSettlingTail('here', { history: [earlier], tail }, allowed);
    return (
      <div id="transcript" data-transcript-chat-id="here">
        {shown.map((row) => (
          <CardMotion
            key={row.key}
            fresh={false}
            follow={() => {}}
            onExit={exitKeys.has(row.key) ? () => finishExit(row.key) : undefined}
          >
            <div data-height="30">{row.key}</div>
          </CardMotion>
        ))}
      </div>
    );
  }
  const { rerender } = render(
    <Overlapping tail={[denied, approval, second]} allowed={new Set()} />,
  );
  await act(async () =>
    rerender(<Overlapping tail={[denied, second]} allowed={new Set([approval.key])} />),
  );
  const firstAnims = animate.mock.results.map(({ value }) => value);
  await act(async () =>
    rerender(<Overlapping tail={[denied]} allowed={new Set([approval.key, second.key])} />),
  );
  await act(async () => {
    for (const move of firstAnims) move.finish();
  });
  expect(screen.queryByText(approval.key)).toBeNull();
  const deniedNode = screen.getByText(denied.key);
  const secondNode = screen.getByText(second.key);
  expect(
    deniedNode.compareDocumentPosition(secondNode) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

test('approving a pending card in history settles and exits at its existing key without remounting later messages', async () => {
  const { rerender } = render(
    <SplitTranscript
      split={{ history: [earlier, approval, later], tail: [] }}
      allowed={new Set()}
      settled={false}
    />,
  );
  const laterNode = screen.getByText('Later message');
  laterNode.focus();
  await act(async () =>
    rerender(
      <SplitTranscript
        split={{ history: [earlier, approval, later], tail: [] }}
        allowed={new Set()}
        settled={true}
      />,
    ),
  );
  const [, receipt] = animate.mock.results.map(({ value }) => value);
  expect(receipt).toBeTruthy();
  receipt.currentTime = 40;

  await act(async () =>
    rerender(
      <SplitTranscript
        split={{ history: [earlier, later], tail: [] }}
        allowed={new Set([approval.key])}
        settled={true}
      />,
    ),
  );
  expect(screen.getByText('You allowed')).toBeTruthy();
  expect(document.activeElement).toBe(laterNode);

  await act(async () => {
    for (const { value } of animate.mock.results) value.finish();
  });
  expect(screen.queryByText('You allowed')).toBeNull();
  expect(screen.getByText('Later message')).toBe(laterNode);
  expect(document.activeElement).toBe(laterNode);
});
