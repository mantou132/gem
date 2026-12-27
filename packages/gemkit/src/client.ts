import { connect, history, titleStore } from '@mantou/gem';
import { setServerElementLoader } from '@mantou/gem-ssr/client';

import { trimTrailingSlash } from './constants';
import { loadServerElement } from './elements';
import { getCommittedTitle, routeStore, startRouter } from './navigation';
import { startPrefetch } from './prefetch';
import { setClientErrorHandler } from './request';
import { formatTitle, type TitleOptions } from './title';
import type { AppClientModule } from './types';

const { path, query, hash } = history.getParams();
const trimmedPath = trimTrailingSlash(path);
if (trimmedPath !== path) history.replace({ path: trimmedPath, query, hash });
// Elements outside the outlet can also access data before route submission.
routeStore({ path: trimmedPath, query });

setServerElementLoader(loadServerElement);

/** Called before route rendering, `appClient` is exported from `src/app.client.ts`. */
export function startClient(options: TitleOptions, { handleError }: AppClientModule = {}) {
  setClientErrorHandler(handleError);
  // Gem clears the title for untitled history entries. Keep the visible page title until navigation commits.
  connect(history.store, () => {
    const title = getCommittedTitle();
    if (!titleStore.title && title) titleStore({ title });
  });
  connect(titleStore, () => {
    document.title = formatTitle(titleStore.title, options);
  });
  startRouter();
  startPrefetch();
}
