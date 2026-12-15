import { useEffect } from 'react';
import type { Row } from '@/transcript';
import { useRealtimeVoiceMode } from './use-realtime-voice';
import { useVoiceMode } from './use-voice-mode';
import { useVoiceSettings } from './voice-data';
import { voiceModeActions } from './voice-mode-store';

export type VoiceModeProps = {
  rows: Row[];
  chatId: string | null;
  botName: string;
  busy: boolean;
  draftKey: string;
  acknowledgement?: string | null;
};

function ClassicVoiceRunner(props: VoiceModeProps) {
  const actions = useVoiceMode(props);
  useEffect(() => {
    voiceModeActions.current = actions;
    return () => {
      voiceModeActions.current = null;
    };
  });
  return null;
}

function RealtimeVoiceRunner({ chatId }: { chatId: string | null }) {
  const actions = useRealtimeVoiceMode({ chatId });
  useEffect(() => {
    voiceModeActions.current = actions;
    return () => {
      voiceModeActions.current = null;
    };
  });
  return null;
}

export function VoiceModeEngine(props: VoiceModeProps) {
  const settings = useVoiceSettings().data;
  const useRealtime = Boolean(props.chatId) && settings?.callEngine !== 'call-classic';
  if (useRealtime) return <RealtimeVoiceRunner chatId={props.chatId} />;
  return <ClassicVoiceRunner {...props} />;
}
