import { preloadCards } from './cards/card-view-surface';
import { preloadFilesDialog } from './composer-files-dialog';

export const preloadChatParts = () =>
  Promise.all([preloadFilesDialog(), preloadCards()]).then(() => undefined);
