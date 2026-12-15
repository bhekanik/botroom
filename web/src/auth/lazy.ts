import { lazyRouteComponent } from '@tanstack/react-router';

export const SignIn = lazyRouteComponent(() => import('./SignIn'), 'SignIn');
export const AppSignIn = lazyRouteComponent(() => import('./AppSignIn'), 'AppSignIn');
export const loadAuthClient = () => import('./auth-client');
