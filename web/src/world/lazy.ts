import { lazy } from 'react';

export const loadHome = () => import('./Home').then((module) => ({ default: module.Home }));
export const Home = lazy(loadHome);
