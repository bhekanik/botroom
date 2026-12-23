import { useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { FileAudio, Mic, Square } from 'lucide-react';
import { createMeeting, errorMessage, uploadMeetingAudio, type Bot } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { Button } from '@/components/ui/button';
import { InlineError, PanelSheet } from '@/forms';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Card } from '@/components/ui/card';

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function MeetingCaptureSheet({
  bot,
  open,
  onOpenChange,
}: {
  bot: Bot;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { state, refresh } = useWorkspace();
  const [mode, setMode] = useState<'record' | 'transcript'>('record');
  const [recording, setRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [title, setTitle] = useState('');
  const [transcript, setTranscript] = useState('');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState('');
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const startedAtRef = useRef<number>(0);

  useEffect(() => {
    if (!recording) return;
    const id = window.setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000)));
    }, 500);
    return () => window.clearInterval(id);
  }, [recording]);

  const stopTracks = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
  };

  const handleOpenChange = (next: boolean) => {
    if (!next && recording) {
      recorderRef.current?.stop();
      stopTracks();
      setRecording(false);
    }
    onOpenChange(next);
  };

  useEffect(() => {
    return () => {
      recorderRef.current?.stop();
      stopTracks();
    };
  }, []);

  const startRecording = async () => {
    setProblem('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setProblem('This browser cannot record audio. Paste a transcript instead.');
      setMode('transcript');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      streamRef.current = stream;
      recorderRef.current = recorder;
      startedAtRef.current = Date.now();
      setElapsedSec(0);
      recorder.start(1000);
      setRecording(true);
    } catch (error) {
      setProblem(errorMessage(error, 'Could not access the microphone.'));
    }
  };

  const finishRecording = async (discard: boolean) => {
    const recorder = recorderRef.current;
    const durationSec = Math.max(1, Math.floor((Date.now() - startedAtRef.current) / 1000));
    setRecording(false);
    if (!recorder) {
      stopTracks();
      return;
    }
    const blob = await new Promise<Blob>((resolve) => {
      recorder.onstop = () =>
        resolve(new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' }));
      recorder.stop();
    });
    stopTracks();
    if (discard) return;
    const context = state.attention?.context ?? '';
    if (!context) {
      setProblem('Not connected yet. Wait a moment and try again.');
      return;
    }
    setSending(true);
    setProblem('');
    try {
      await uploadMeetingAudio({
        botId: bot.id,
        title: title.trim() || undefined,
        durationSec,
        blob,
        context,
      });
      setTitle('');
      await refresh();
      onOpenChange(false);
    } catch (error) {
      setProblem(errorMessage(error, 'Could not process meeting audio.'));
    } finally {
      setSending(false);
    }
  };

  const sendTranscript = async () => {
    if (!transcript.trim()) return;
    setSending(true);
    setProblem('');
    try {
      await createMeeting({
        botId: bot.id,
        title: title.trim() || undefined,
        transcript: transcript.trim(),
      });
      setTitle('');
      setTranscript('');
      await refresh();
      onOpenChange(false);
    } catch (error) {
      setProblem(errorMessage(error, 'Could not send meeting notes.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <PanelSheet
      open={open}
      onOpenChange={handleOpenChange}
      title={`Capture meeting for ${bot.name}`}
      description={`Record audio or paste a transcript. ${bot.name} writes the summary, decisions, and action items in this chat.`}
    >
      <div className="flex flex-col gap-4">
        <ToggleGroup
          aria-label="Capture mode"
          variant="pill"
          deselectable={false}
          disabled={recording || sending}
          value={[mode]}
          onValueChange={([next]) => {
            if (next === 'record' || next === 'transcript') setMode(next);
          }}
        >
          <ToggleGroupItem value="record">
            <Mic aria-hidden className="size-3.5" strokeWidth={1.75} />
            Record audio
          </ToggleGroupItem>
          <ToggleGroupItem value="transcript">
            <FileAudio aria-hidden className="size-3.5" strokeWidth={1.75} />
            Paste transcript
          </ToggleGroupItem>
        </ToggleGroup>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`meeting-title-${bot.id}`}>Meeting title</Label>
          <Input
            id={`meeting-title-${bot.id}`}
            type="text"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Optional"
            disabled={sending}
          />
        </div>

        {mode === 'record' ? (
          <Card variant="plain">
            <p className="text-sm text-muted-foreground">
              {recording
                ? `Recording ${formatDuration(elapsedSec)}. Let people know you are taking notes.`
                : 'Botroom transcribes the audio and posts the notes in your conversation.'}
            </p>
            <div className="flex flex-wrap gap-2">
              {recording ? (
                <>
                  <Button
                    variant="destructive"
                    disabled={sending}
                    onClick={() => void finishRecording(false)}
                  >
                    <Square aria-hidden className="size-3.5 fill-current" />
                    Stop & send
                  </Button>
                  <Button
                    variant="outline"
                    disabled={sending}
                    onClick={() => void finishRecording(true)}
                  >
                    Discard
                  </Button>
                </>
              ) : (
                <Button disabled={sending} onClick={() => void startRecording()}>
                  <Mic aria-hidden className="size-4" strokeWidth={1.75} />
                  {sending ? 'Sending…' : 'Start recording'}
                </Button>
              )}
            </div>
          </Card>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`meeting-transcript-${bot.id}`}>Transcript</Label>
              <Textarea
                id={`meeting-transcript-${bot.id}`}
                rows={6}
                value={transcript}
                onChange={(event) => setTranscript(event.target.value)}
                placeholder={`Paste a meeting transcript for ${bot.name}…`}
                disabled={sending}
                className="resize-y"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" disabled={sending} onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                disabled={sending || !transcript.trim()}
                onClick={() => void sendTranscript()}
              >
                {sending ? 'Sending…' : `Send to ${bot.name}`}
              </Button>
            </div>
          </div>
        )}

        <InlineError message={problem} />

        <div className="border-t border-border/70 pt-3">
          <Link
            to="/logs"
            search={{ bot: bot.id, tab: 'meetings' }}
            onClick={() => onOpenChange(false)}
            className="text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
          >
            View past meetings in Activity & logs
          </Link>
        </div>
      </div>
    </PanelSheet>
  );
}
