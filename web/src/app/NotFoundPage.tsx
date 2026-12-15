import { useEffect } from 'react';
import { Link } from '@tanstack/react-router';
import { BotFace, type FaceSpec } from '@/faces';

const FACE: FaceSpec = { v: 1, body: 'blob', color: 'sky', eyes: 'pill', eyeScale: 1 };

export function NotFoundPage() {
  useEffect(() => {
    document.title = 'Page not found · Botroom';
  }, []);
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-10 text-center">
      <BotFace face={FACE} state="idle" size={120} label="Botroom" />
      <h1 className="mt-6 text-2xl font-semibold tracking-tight">
        There’s nothing at this address
      </h1>
      <p className="mt-2 max-w-sm text-base text-muted-foreground">
        The link may be old or mistyped. Your bots are in Botroom.
      </p>
      <Link
        to="/"
        className="mt-6 inline-flex h-10 items-center rounded-[10px] bg-primary px-5 text-base font-medium text-primary-foreground transition-opacity duration-[120ms] hover:opacity-90"
      >
        Go to Botroom
      </Link>
    </main>
  );
}
