export function BandLight({ words }: { words: string }) {
  return <span aria-hidden className="status-band-light" data-words={words} />;
}
