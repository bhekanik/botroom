import { lazySurface } from '@/lib/lazy-surface';

export const cardView = lazySurface(() => import('./CardView').then((module) => module.CardView), {
  loading: (
    <div
      role="status"
      aria-label="Loading card"
      className="h-16 rounded-xl bg-accent/60 animate-pulse"
    />
  ),
  failed: 'This card didn’t load, so nothing has been decided.',
});

export const preloadCards = cardView.preload;
