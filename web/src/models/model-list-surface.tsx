import { LoaderCircle } from 'lucide-react';
import { lazySurface } from '@/lib/lazy-surface';

export const modelList = lazySurface(
  () => import('./ModelList').then((module) => module.ModelList),
  {
    loading: (
      <div
        role="status"
        className="flex h-40 items-center justify-center gap-2 text-sm text-muted-foreground"
      >
        <LoaderCircle aria-hidden className="size-3.5 animate-spin" strokeWidth={1.75} />
        Loading models
      </div>
    ),
    failed: 'The model list didn’t load.',
  },
);
export const preloadModelList = modelList.preload;
