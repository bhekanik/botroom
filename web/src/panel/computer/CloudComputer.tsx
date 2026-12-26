import { useState } from 'react';
import { stillOf, type Bot, type Cloud, type CloudJob } from '@/data';
import { type Control, ReleaseDialog, ControlSheet, TakeOverDialog } from './CloudComputerControls';
import { CloudNotes } from './CloudNotes';
import { CloudScreen } from './CloudScreen';
import { ComputerStill } from './ComputerStill';
import { useCloudComputer } from './use-cloud-computer';
import { Card } from '@/components/ui/card';

export function CloudComputer({ bot, chatId, cloud }: { bot: Bot; chatId: string; cloud: Cloud }) {
  const session = useCloudComputer(chatId, cloud);
  const { botJob, held, leased, watching, action } = session;
  const [control, setControl] = useState<Control>(null);
  const [takeOver, setTakeOver] = useState(false);
  const [release, setRelease] = useState(false);
  const controlled = leased ?? (held ? botJob : null);
  return (
    <Card
      variant="muted"
      size="none"
      render={<section />}
      aria-label="Cloud computer"
      className="gap-3 p-3"
    >
      {!leased && !watching && <LastSeen bot={bot} cloud={cloud} botJob={botJob} />}
      <CloudScreen
        bot={bot}
        chatId={chatId}
        session={session}
        onControl={setControl}
        onTakeOver={() => setTakeOver(true)}
        onRelease={() => setRelease(true)}
      />
      <CloudNotes botId={bot.id} cloud={cloud} note={session.note} problem={action.problem} />

      {botJob && !held && (
        <TakeOverDialog
          chatId={chatId}
          botName={bot.name}
          job={botJob}
          open={takeOver}
          onOpenChange={setTakeOver}
        />
      )}
      {leased && (
        <ReleaseDialog
          chatId={chatId}
          job={leased}
          open={release}
          onOpenChange={setRelease}
          onReleased={session.released}
        />
      )}
      {controlled && (
        <ControlSheet
          mode={control}
          onClose={() => setControl(null)}
          run={(body) => session.act(body, controlled)}
        />
      )}
    </Card>
  );
}

function LastSeen({ bot, cloud, botJob }: { bot: Bot; cloud: Cloud; botJob: CloudJob | null }) {
  const still = stillOf(cloud, bot.id);
  if (!still) return null;
  return (
    <ComputerStill
      botId={bot.id}
      botName={bot.name}
      version={still.version}
      line={still.line}
      waiting={still.waiting}
      working={botJob?.inUse === true}
      needsYou={botJob?.needsYou === true}
    />
  );
}
