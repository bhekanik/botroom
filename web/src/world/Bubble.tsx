import type { BubbleKind } from './behaviour';
import { Button } from '@/components/ui/button';

type Props = {
  kind: BubbleKind | null;
  text: string;
  name: string;
  onOpen: () => void;
  bubbleRef: (el: HTMLElement | null) => void;
  tailRef: (el: HTMLElement | null) => void;
};

export const TAIL_PATH = 'M0 0 C6 0 8.2 3.2 9.1 7.4 Q10 10.6 10.9 7.4 C11.8 3.2 14 0 20 0 Z';

export function Bubble({ kind, text, name, onOpen, bubbleRef, tailRef }: Props) {
  if (!kind) return null;

  if (kind === 'speech' || kind === 'muted') {
    return (
      <Button
        ref={bubbleRef}
        hidden
        variant="bare"
        className={`wbb wbb--${kind}`}
        aria-label={`${name}: ${text}. Open`}
        onClick={onOpen}
      >
        <span className="wbb-box">
          {kind === 'speech' && <span className="wbb-dot" aria-hidden="true" />}
          <span className="wbb-label">{text}</span>
        </span>
        <span className="wbb-tail" ref={tailRef} aria-hidden="true">
          <svg width="20" height="11" viewBox="0 0 20 11" aria-hidden="true">
            <path d={TAIL_PATH} />
          </svg>
        </span>
      </Button>
    );
  }

  if (kind === 'thought' || kind === 'chat') {
    return (
      <div ref={bubbleRef} hidden className={`wbb wbb--${kind}`} aria-hidden="true">
        <span className="wbb-box">
          <span className="wbb-dots">
            <span />
            <span />
            <span />
          </span>
        </span>
        <span className="wbb-tail" ref={tailRef}>
          {kind === 'thought' ? (
            <span className="wbb-puffs">
              <span />
              <span />
            </span>
          ) : (
            <svg width="20" height="11" viewBox="0 0 20 11" aria-hidden="true">
              <path d={TAIL_PATH} />
            </svg>
          )}
        </span>
      </div>
    );
  }

  if (kind === 'wait') {
    return (
      <div ref={bubbleRef} hidden className="wbb wbb--wait" aria-hidden="true">
        <span className="wbb-box">
          <svg
            width="14"
            height="16"
            viewBox="0 0 14 16"
            aria-hidden="true"
            className="wbb-hourglass"
          >
            <path d="M3 1.5h8a1 1 0 0 1 1 1c0 2.4-1.6 3.9-3.4 5.5 1.8 1.6 3.4 3.1 3.4 5.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1c0-2.4 1.6-3.9 3.4-5.5C3.6 6.4 2 4.9 2 2.5a1 1 0 0 1 1-1Z" />
            <path className="wbb-sand" d="M4.6 12.6c.6-1.2 1.4-1.9 2.4-2.6 1 .7 1.8 1.4 2.4 2.6Z" />
          </svg>
        </span>
        <span className="wbb-tail" ref={tailRef} hidden />
      </div>
    );
  }

  return (
    <div ref={bubbleRef} hidden className="wbb wbb--sleep" aria-hidden="true">
      <span className="wbb-z">z</span>
      <span className="wbb-z">z</span>
      <span className="wbb-z">z</span>
      <span className="wbb-tail" ref={tailRef} hidden />
    </div>
  );
}
