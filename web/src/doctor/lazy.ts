import { lazy } from 'react';

export const loadDoctorPage = () =>
  import('./DoctorPage').then((module) => ({ default: module.DoctorPage }));
export const DoctorPage = lazy(loadDoctorPage);
