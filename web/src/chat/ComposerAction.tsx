import { useSyncExternalStore, type ComponentProps } from 'react';
import { ArrowUp, AudioLines } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib';
import { voiceMode } from '@/voice';

export type SendState = {
  label: string;
  disabled: boolean;
  busy: boolean;
  ready: boolean;
  tone?: 'bot' | 'primary';
};

type Action = {
  tip: string;
  button: ComponentProps<typeof Button>;
};

function voiceAction(wanted: boolean, dictating: boolean): Action {
  const blocked = dictating && !wanted;
  return {
    tip: wanted ? 'Stop voice mode · Esc' : blocked ? 'Finish dictating first' : 'Talk hands-free',
    button: {
      type: 'button',
      'aria-label': wanted ? 'Stop voice mode' : 'Start voice mode',
      'aria-pressed': wanted,
      'aria-disabled': blocked || undefined,
      onClick: blocked ? undefined : () => voiceMode.request(!wanted),
      variant: 'ghost',
      className: wanted
        ? 'bg-destructive/15 text-destructive hover:bg-destructive/25'
        : 'bg-accent text-foreground hover:bg-accent/70',
    },
  };
}

function sendAction(send: SendState, dictating: boolean): Action {
  const active = send.ready && !dictating;
  return {
    tip: 'Enter to send · Shift+Enter for a new line',
    button: {
      type: 'submit',
      'aria-label': send.label,
      'aria-busy': send.busy || undefined,
      disabled: send.disabled || dictating,
      variant: active ? 'default' : 'secondary',
      className: cn(
        active &&
          send.tone !== 'primary' &&
          'bg-bot-bubble text-bot-bubble-foreground hover:bg-bot-bubble hover:opacity-90',
        !active && 'text-muted-foreground disabled:opacity-100',
        send.busy &&
          'opacity-60 disabled:opacity-60 disabled:pointer-events-auto data-disabled:pointer-events-auto',
      ),
    },
  };
}

export function ComposerAction({
  voice,
  dictating,
  send,
}: {
  voice: boolean;
  dictating: boolean;
  send: SendState;
}) {
  const wanted = useSyncExternalStore(voiceMode.subscribe, () => voiceMode.snapshot().wanted);
  const showVoice = voice || (wanted && send.busy && !send.ready);
  const { button, tip } = showVoice ? voiceAction(wanted, dictating) : sendAction(send, dictating);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            {...button}
            data-accent={showVoice ? undefined : 'send'}
            size="icon-lg"
            className={cn(
              'rounded-full aria-disabled:opacity-40 pointer-coarse:size-11',
              button.className,
            )}
          >
            <span aria-hidden className="action-glyph" data-alternate={!showVoice}>
              <AudioLines className="size-[18px]" strokeWidth={1.75} />
              <ArrowUp className="size-[18px]" strokeWidth={2} />
            </span>
          </Button>
        }
      />
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}
