import { useCallback, useEffect } from 'react';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  redirect,
  useNavigate,
  useRouter,
  useRouterState,
} from '@tanstack/react-router';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Workspace } from './Workspace';
import {
  fallbackMotion,
  supportsWorkspaceTransitions,
  workspaceTransition,
} from './workspace-transition';
import { linuxApp, useTheme } from '@/lib';
import { CrashPage } from './CrashPage';
import { NotFoundPage } from './NotFoundPage';
import { search } from '@/routes';
import { logsPageParams } from '@/activity';
import { searchPageParams } from '@/search';
import { LiveProvider, refreshState } from '@/live';
import { writeMessage } from '@/shortcuts';
import { APP_SIGN_IN_PATH, AppSignIn, SignIn, signInHref, signInSearch } from '@/auth';

function Root() {
  useTheme();
  const signedIn = useRouterState({
    select: (s) =>
      s.location.pathname !== '/sign-in' &&
      s.location.pathname !== APP_SIGN_IN_PATH &&
      s.matches.some((match) => match.routeId !== rootRoute.id),
  });
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const toSignIn = useCallback(() => {
    const { pathname, searchStr } = router.state.location;
    void navigate({ href: signInHref(pathname + searchStr) });
  }, [navigate, router]);
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: unknown;
        url?: unknown;
        chatId?: unknown;
      } | null;
      if (!data || data.type !== 'OPEN_NOTIFICATION') return;
      if (typeof data.url !== 'string' || !/^\/(?!\/)[^\s\\]*$/.test(data.url)) return;
      event.ports?.[0]?.postMessage({ ok: true });
      if (typeof data.chatId === 'string' && data.chatId) {
        void refreshState(queryClient, data.chatId);
      }
      void navigate({ href: data.url });
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [navigate, queryClient]);
  useEffect(() => linuxApp()?.onOpenPath((path) => void navigate({ href: path })), [navigate]);
  useEffect(
    () =>
      linuxApp()?.onWriteMessage((path) =>
        writeMessage(path ? () => void navigate({ href: path }) : null),
      ),
    [navigate],
  );
  return (
    <LiveProvider enabled={signedIn} onSignedOut={toSignIn}>
      <Outlet />
    </LiveProvider>
  );
}

const rootRoute = createRootRouteWithContext<{
  motion: ReturnType<typeof fallbackMotion> | null;
}>()({
  component: Root,
  errorComponent: CrashPage,
  beforeLoad: ({ context, location, preload }) =>
    preload ? undefined : context.motion?.leave(location),
});

const signIn = createRoute({
  getParentRoute: () => rootRoute,
  path: '/sign-in',
  validateSearch: signInSearch,
  component: SignInRoute,
});
function SignInRoute() {
  const { next } = signIn.useSearch();
  return <SignIn returnTo={next} />;
}

const appSignIn = createRoute({
  getParentRoute: () => rootRoute,
  path: APP_SIGN_IN_PATH,
  component: AppSignIn,
});

const index = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: Workspace,
  validateSearch: search,
  beforeLoad: ({ location }) => {
    if (location.hash && /(^|&)invite=/.test(location.hash))
      throw redirect({ to: '/sign-in', hash: location.hash });
  },
});
const searchPage = createRoute({
  getParentRoute: () => rootRoute,
  path: '/search',
  component: Workspace,
  validateSearch: search.extend(searchPageParams.shape),
});
const retiredNeedsYou = createRoute({
  getParentRoute: () => rootRoute,
  path: '/needs-you',
  beforeLoad: () => {
    throw redirect({ to: '/', replace: true });
  },
});
const doctor = createRoute({
  getParentRoute: () => rootRoute,
  path: '/doctor',
  component: Workspace,
  validateSearch: search,
});
const logs = createRoute({
  getParentRoute: () => rootRoute,
  path: '/logs',
  component: Workspace,
  validateSearch: search.extend(logsPageParams.shape),
});
const bot = createRoute({
  getParentRoute: () => rootRoute,
  path: '/b/$botId',
  component: Workspace,
  validateSearch: search,
});
const chat = createRoute({
  getParentRoute: () => rootRoute,
  path: '/b/$botId/c/$chatId',
  component: Workspace,
  validateSearch: search,
});
const conversations = createRoute({
  getParentRoute: () => rootRoute,
  path: '/b/$botId/chats',
  validateSearch: search,
  beforeLoad: ({ params, search: carried }) => {
    throw redirect({
      to: '/b/$botId',
      params: { botId: params.botId },
      search: carried,
      replace: true,
    });
  },
});

const group = createRoute({
  getParentRoute: () => rootRoute,
  path: '/g/$groupId',
  component: Workspace,
  validateSearch: search,
});

const routeTree = rootRoute.addChildren([
  signIn,
  appSignIn,
  index,
  retiredNeedsYou,
  searchPage,
  doctor,
  logs,
  bot,
  conversations,
  chat,
  group,
]);

export function createAppRouter(queryClient: QueryClient) {
  void queryClient;
  const motion = supportsWorkspaceTransitions() ? null : fallbackMotion();
  const router = createRouter({
    routeTree,
    context: { motion },
    defaultPreload: false,
    defaultViewTransition: !motion
      ? { types: ({ fromLocation, toLocation }) => workspaceTransition(fromLocation, toLocation) }
      : false,
    scrollRestoration: false,
    defaultErrorComponent: CrashPage,
    defaultNotFoundComponent: NotFoundPage,
  });
  if (motion) router.subscribe('onResolved', motion.enter);
  return router;
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
