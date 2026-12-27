import { history } from '@mantou/gem';
import { GemLinkElement } from '@mantou/gem/elements/link';

import { prefetchServerData } from './cache';
import { trimTrailingSlash } from './constants';
import { prefetchElements } from './elements';
import { needServerData } from './navigation';
import { matchRoutes } from './route';

/**
 * Prefetch paths (excluding language prefixes) for layout and page modules, server data, and pure server elements
 *
 * Reuse displayed layout data as in navigation. No request needed when server-side data is available.
 */
function prefetch(path: string, search: string) {
  const routes = matchRoutes(path);
  for (const { info } of routes) info.load();
  if (needServerData(routes)) prefetchServerData(path, search);
  prefetchElements(path, search);
}

// Links pointing to internal pages return paths without the language prefix
function getLinkTarget(event: Event) {
  const link = event.composedPath().find((node) => node instanceof GemLinkElement);
  if (!link || link.target === '_blank') return;
  const url = new URL(link._getLocationString(), location.href);
  if (url.origin !== location.origin) return;
  return { path: trimTrailingSlash(url.pathname), search: url.search };
}

/** Prefetch when link is hovered or focused */
export function startPrefetch() {
  const onIntent = (event: Event) => {
    const target = getLinkTarget(event);
    const { path } = history.getParams();
    if (target && target.path + target.search !== path + location.search) {
      prefetch(target.path, target.search);
    }
  };
  document.addEventListener('pointerover', onIntent);
  document.addEventListener('focusin', onIntent);
}
