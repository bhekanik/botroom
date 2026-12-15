import './lib/zod-config';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { CSPProvider } from '@base-ui/react/csp-provider';
import { QueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { RouterProvider } from '@tanstack/react-router';
import { TooltipProvider } from '@/components/ui/tooltip';
import { createAppRouter } from '@/app';
import { signInHref } from '@/auth';
import { onUnauthorized } from '@/data';
import {
  STATE_CACHE_BUSTER,
  STATE_CACHE_MAX_AGE_MS,
  STATE_GC_MS,
  afterStateRestore,
  followSignOutElsewhere,
  forgetStateCache,
  shouldCacheQuery,
  stateCachePersister,
} from '@/live';
import { ToastProvider } from '@/components';
import { PwaRegistration } from '@/pwa';
import { followMotionElsewhere } from '@/settings';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 0, refetchOnWindowFocus: true } },
});
queryClient.setQueryDefaults(['state'], { gcTime: STATE_GC_MS });
followSignOutElsewhere(queryClient);
followMotionElsewhere();
const router = createAppRouter(queryClient);
router.subscribe('onResolved', ({ toLocation }) => {
  if (toLocation.pathname === '/sign-in') void forgetStateCache(queryClient);
});
onUnauthorized(() => {
  void forgetStateCache(queryClient);
  const { pathname, searchStr } = router.state.location;
  if (pathname !== '/sign-in') void router.navigate({ href: signInHref(pathname + searchStr) });
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CSPProvider disableStyleElements>
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister: stateCachePersister,
          maxAge: STATE_CACHE_MAX_AGE_MS,
          buster: STATE_CACHE_BUSTER,
          dehydrateOptions: {
            shouldDehydrateQuery: shouldCacheQuery,
            shouldDehydrateMutation: () => false,
          },
        }}
        onSuccess={() => afterStateRestore(queryClient)}
      >
        <TooltipProvider delay={400}>
          <ToastProvider>
            <RouterProvider router={router} />
            <PwaRegistration />
          </ToastProvider>
        </TooltipProvider>
      </PersistQueryClientProvider>
    </CSPProvider>
  </StrictMode>,
);
