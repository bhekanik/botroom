import { useEffect } from 'react';
import { Link } from '@tanstack/react-router';
import { BotFace, type FaceSpec } from '@/faces';
import { buttonVariants } from '@/components/ui/button-variants';
import { cn } from '@/lib';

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
      <Link to="/" className={cn(buttonVariants({ size: 'xl' }), 'mt-6 h-10')}>
        Go to Botroom
      </Link>
    </main>
  );
}
