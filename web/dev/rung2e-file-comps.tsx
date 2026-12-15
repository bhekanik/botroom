import '../src/lib/zod-config';
import { useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowLeft,
  ArrowUp,
  Check,
  Download,
  FileText,
  FolderOpen,
  LockKeyhole,
  Paperclip,
  ShieldAlert,
} from 'lucide-react';
import { Button } from '../src/components/ui/button';
import { Confirm } from '../src/panel/Confirm';
import { BotFace } from '../src/faces/BotFace';
import type { FaceSpec } from '../src/faces/face-spec';
import '../src/index.css';

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle('dark', params.get('theme') !== 'light');
const face: FaceSpec = { v: 1, body: 'pebble', color: 'sky', eyes: 'pill', eyeScale: 1 };
const filename = 'household-budget.xlsx';

function BotLine({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <BotFace face={face} size={24} state="idle" label="ButlerBot, ready" />
      <div className="min-w-0 flex-1 text-body leading-6">{children}</div>
    </div>
  );
}

function FileCard() {
  const [downloaded, setDownloaded] = useState(false);
  const download = () => {
    const url = URL.createObjectURL(
      new Blob(['Design fixture only. The production action downloads the actual file.\n'], {
        type: 'application/octet-stream',
      }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'botroom-file-design-fixture.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setDownloaded(true);
  };
  return (
    <article
      aria-label={`File: ${filename}`}
      className="mt-3 max-w-md overflow-hidden rounded-card border border-border bg-card text-card-foreground"
    >
      <div className="flex items-start gap-3 p-3">
        <FileText
          aria-hidden
          className="mt-0.5 size-6 shrink-0 text-muted-foreground"
          strokeWidth={1.5}
        />
        <div className="min-w-0 flex-1">
          <p className="break-words text-base font-medium">{filename}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">84 KB · Excel spreadsheet</p>
          <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldAlert aria-hidden className="size-3.5" />
            Outside content
          </p>
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-border px-3 py-2">
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <LockKeyhole aria-hidden className="size-3.5" />
          Only you
        </span>
        <Button variant="secondary" onClick={download} className="h-10 px-3 sm:h-8">
          {downloaded ? <Check /> : <Download />}
          {downloaded ? 'Downloaded' : 'Download'}
        </Button>
      </div>
    </article>
  );
}

function ComputerDetails() {
  const [confirm, setConfirm] = useState(false);
  const [cleared, setCleared] = useState(false);
  return (
    <section className="max-w-md">
      <h2 className="text-base font-medium">Saved files and sign-ins</h2>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        ButlerBot keeps its files and website sign-ins between tasks.
      </p>
      {cleared ? (
        <p role="status" className="mt-5 text-sm leading-6">
          Files and sign-ins cleared. ButlerBot starts with an empty computer next time.
        </p>
      ) : (
        <>
          <p className="mt-5 text-sm leading-6">
            Clearing stops its computer and removes those files and sign-ins. Your chats and saved
            Library copies stay.
          </p>
          <Button variant="outline" className="mt-4" onClick={() => setConfirm(true)}>
            Clear files and sign-ins
          </Button>
        </>
      )}
      <p className="mt-5 text-xs leading-5 text-muted-foreground">
        Design fixture. This action changes only this preview.
      </p>
      {cleared && (
        <Button variant="ghost" className="mt-2" onClick={() => setCleared(false)}>
          Reset fixture
        </Button>
      )}
      <Confirm
        open={confirm}
        onOpenChange={setConfirm}
        title="Clear files and sign-ins?"
        confirmLabel="Clear files and sign-ins"
        description="This stops ButlerBot’s computer, removes its files and signs it out of websites. The files cannot be restored. Your chats and saved Library copies stay."
        onConfirm={async () => {
          setCleared(true);
        }}
      />
    </section>
  );
}

type View = 'conversation' | 'library' | 'computer';

function FileConversation({ otherPerson, tooLarge }: { otherPerson: boolean; tooLarge: boolean }) {
  return (
    <>
      <div className="mb-7 ml-auto max-w-[88%] rounded-bubble bg-muted px-4 py-2.5 text-body">
        Please put the household budget in a spreadsheet and send me the file.
      </div>
      <BotLine>
        {otherPerson ? (
          <p>I sent BK’s file privately.</p>
        ) : tooLarge ? (
          <p>The file is 31 MB. I can send up to 25 MiB, so I’ll split it into smaller files.</p>
        ) : (
          <>
            <p>
              Here’s your budget. I kept the monthly totals on the first sheet and the transactions
              on the second.
            </p>
            <FileCard />
            <p className="mt-2 text-xs text-muted-foreground">Also in ButlerBot’s Library</p>
          </>
        )}
      </BotLine>
      <div className="flex-1" />
      <div className="mt-12 flex items-end gap-2 rounded-[20px] border border-input bg-card p-3">
        <Button variant="ghost" size="icon" aria-label="Attachments in this design" disabled>
          <Paperclip />
        </Button>
        <label className="min-w-0 flex-1">
          <span className="sr-only">Message ButlerBot</span>
          <textarea
            placeholder="Message ButlerBot…"
            className="min-h-8 w-full resize-none bg-transparent py-1 text-body outline-none"
            rows={1}
          />
        </label>
        <Button size="icon" aria-label="Send is unavailable in this design fixture" disabled>
          <ArrowUp />
        </Button>
      </div>
    </>
  );
}

function LibraryPreview({ otherPerson, onOpen }: { otherPerson: boolean; onOpen: () => void }) {
  return (
    <>
      <h2 className="mb-3 text-sm font-medium text-muted-foreground">Today</h2>
      {otherPerson ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          Files ButlerBot finds or makes for you appear here.
        </p>
      ) : (
        <>
          <button
            onClick={onOpen}
            className="flex items-center gap-3 rounded-card bg-card p-4 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          >
            <FileText aria-hidden className="size-5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block break-words text-base font-medium">{filename}</span>
              <span className="block text-xs text-muted-foreground">
                84 KB · Household budget · Only you
              </span>
            </span>
            <ArrowLeft aria-hidden className="size-4 rotate-180 text-muted-foreground" />
          </button>
          <p className="mt-4 text-sm text-muted-foreground">
            The copy in your Library stays available when ButlerBot’s computer is offline.
          </p>
        </>
      )}
    </>
  );
}

function FileView({
  view,
  otherPerson,
  tooLarge,
  onOpen,
}: {
  view: View;
  otherPerson: boolean;
  tooLarge: boolean;
  onOpen: () => void;
}) {
  if (view === 'computer') {
    return otherPerson ? (
      <p className="text-sm leading-6 text-muted-foreground">
        Only ButlerBot’s owner can manage its computer.
      </p>
    ) : (
      <ComputerDetails />
    );
  }
  if (view === 'library') return <LibraryPreview otherPerson={otherPerson} onOpen={onOpen} />;
  return <FileConversation otherPerson={otherPerson} tooLarge={tooLarge} />;
}

function App() {
  const [view, setView] = useState<View>('conversation');
  const [otherPerson, setOtherPerson] = useState(false);
  const [tooLarge, setTooLarge] = useState(false);
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-5xl px-4 py-5 sm:px-8">
        <div className="mb-7 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
          <span>File handoff · design fixture</span>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              onClick={() => setView(view === 'computer' ? 'conversation' : 'computer')}
            >
              {view === 'computer' ? 'Back to files' : 'Computer details'}
            </Button>
            <Button variant="ghost" onClick={() => setOtherPerson(!otherPerson)}>
              {otherPerson ? 'View as BK' : 'View as another person'}
            </Button>
            <Button variant="ghost" onClick={() => setTooLarge(!tooLarge)}>
              {tooLarge ? 'Show success' : 'Show large file'}
            </Button>
            <a
              href={`?theme=${document.documentElement.classList.contains('dark') ? 'light' : 'dark'}`}
              className="rounded-control px-2 py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Change theme
            </a>
          </div>
        </div>
        <div className="grid min-h-[600px] overflow-hidden rounded-card border border-border bg-background sm:grid-cols-[180px_1fr]">
          <aside className="hidden border-r border-border bg-sidebar p-4 sm:block">
            <p className="mb-7 text-lg font-medium">Botroom</p>
            <div className="flex items-center gap-2 rounded-row bg-sidebar-accent px-2 py-2.5">
              <BotFace face={face} size={24} state="idle" label="ButlerBot, ready" />
              <span className="text-base">ButlerBot</span>
            </div>
          </aside>
          <main className="flex min-w-0 flex-col">
            <header className="flex h-16 items-center justify-between gap-3 border-b border-border px-5">
              <div className="flex items-center gap-2">
                <BotFace face={face} size={24} state="idle" label="ButlerBot, ready" />
                <h1 className="text-lg font-medium">
                  {view === 'computer' ? 'Computer' : view === 'library' ? 'Library' : 'ButlerBot'}
                </h1>
              </div>
              <Button
                variant="ghost"
                onClick={() => setView(view === 'conversation' ? 'library' : 'conversation')}
              >
                {view === 'conversation' ? <FolderOpen /> : <ArrowLeft />}
                {view === 'conversation' ? 'Library' : 'Conversation'}
              </Button>
            </header>
            <div className="flex flex-1 flex-col px-5 py-6 sm:px-7">
              <FileView
                view={view}
                otherPerson={otherPerson}
                tooLarge={tooLarge}
                onOpen={() => setView('conversation')}
              />
            </div>
          </main>
        </div>
        <p className="mt-4 text-xs text-muted-foreground">
          Download produces a labeled text fixture. This design does not send messages or open an
          account.
        </p>
      </div>
    </div>
  );
}

const root = createRoot(document.getElementById('root')!);
root.render(<App />);
if (import.meta.hot) import.meta.hot.dispose(() => root.unmount());
