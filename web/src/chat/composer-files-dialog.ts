import { lazyDialog } from '@/lib';

const filesDialog = lazyDialog(() => import('./FilesDialog').then((module) => module.FilesDialog));

export const ComposerFilesDialog = filesDialog.Component;

export const preloadFilesDialog = filesDialog.preload;
