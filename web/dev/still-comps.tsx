import '../src/lib/zod-config';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '../src/components/ui/button';
import { ComputerStill } from '../src/panel/computer/ComputerStill';
import '../src/index.css';

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle('dark', params.get('theme') === 'dark');

function draw(): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 700;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#fbfaf7';
  c.fillRect(0, 0, 1024, 700);
  c.fillStyle = '#2f5d3a';
  c.fillRect(0, 0, 1024, 72);
  c.fillStyle = '#fff';
  c.font = '600 28px sans-serif';
  c.fillText('Fernhill Garden Supplies', 40, 46);
  c.fillStyle = '#222';
  c.font = '600 34px sans-serif';
  c.fillText('Spring planting', 40, 150);
  c.fillStyle = '#555';
  c.font = '20px sans-serif';
  c.fillText('Seeds, bulbs and tools for the beds you are planning now.', 40, 190);
  for (let i = 0; i < 3; i++) {
    c.fillStyle = '#e8efe2';
    c.fillRect(40 + i * 320, 240, 290, 260);
    c.fillStyle = '#9bb98a';
    c.fillRect(40 + i * 320, 240, 290, 150);
    c.fillStyle = '#222';
    c.font = '600 20px sans-serif';
    c.fillText(['Lavender seed packet', 'Bulb planter', 'Garden gloves'][i]!, 56 + i * 320, 430);
    c.fillStyle = '#555';
    c.font = '18px sans-serif';
    c.fillText(['£2.40', '£8.95', '£6.50'][i]!, 56 + i * 320, 462);
  }
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob!), 'image/jpeg', 0.5));
}
const image = draw();
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) =>
  String(input).endsWith('/computer/still')
    ? new Response(await image, { headers: { 'Content-Type': 'image/jpeg' } })
    : realFetch(input, init);

const BOT = { id: 'bot', name: 'Researcher' };
function Card({
  working,
  still,
}: {
  working: boolean;
  still: { version: number | null; line: string | null; waiting: boolean };
}) {
  return (
    <div className="flex flex-col gap-3 rounded-[14px] bg-card p-3">
      <ComputerStill
        botId={BOT.id}
        botName={BOT.name}
        version={still.version}
        line={still.line}
        waiting={still.waiting}
        working={working}
      />
      {working ? (
        <div className="flex items-center gap-3">
          <span aria-hidden className="size-7 rounded-full bg-muted" />
          <p className="min-w-0 flex-1 text-base">{BOT.name} has control</p>
          <Button variant="outline">Take over</Button>
        </div>
      ) : (
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            No computer running for this chat.
          </p>
          <Button variant="outline">Start a computer</Button>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <main className="mx-auto flex max-w-[400px] flex-col gap-6 bg-background p-4 text-foreground">
      <h1 className="text-sm text-muted-foreground">Working · the bot is reading a page</h1>
      <Card working still={{ version: 1, line: 'reading a page', waiting: false }} />
      <h1 className="text-sm text-muted-foreground">Working · a card waits on the person</h1>
      <Card working still={{ version: 2, line: 'clicking', waiting: true }} />
      <h1 className="text-sm text-muted-foreground">Stopped · the last thing it saw</h1>
      <Card working={false} still={{ version: 3, line: 'reading a page', waiting: false }} />
      <h1 className="text-sm text-muted-foreground">Working · a card waits and no picture yet</h1>
      <Card working still={{ version: null, line: null, waiting: true }} />
    </main>
  </StrictMode>,
);
