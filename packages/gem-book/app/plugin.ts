/// <reference path="./env.d.ts" />

/**
 * The plugin's public API (`gem-book/plugin`), accessible to all site plugins and the local `<gbp-import>` module.
 */
import { createStore } from '@mantou/gem';

import type { Doc, Site, SiteConfig } from './lib/types';

export { htmlTemplate } from '@mantou/gemkit';

export { type Theme, theme } from './lib/theme';
export type { Content, Doc, Heading, LinkItem, SidebarItem, Site, SiteConfig } from './lib/types';
export { getGlobal } from './lib/utils';

export interface BookState {
  /** Website configuration */
  config: SiteConfig;
  /** Current language */
  lang: string;
  /** The current page path, excluding the language prefix, e.g. `/v1/guide` */
  path: string;
  /** The old version of the current page. The latest version is empty. */
  version: string;
  /** Website navigation and sidebar, including the old version */
  site?: Site;
  /** The current document is not a document page (e.g. 404) and is empty. */
  doc?: Doc;
}

/**
 * Website and current page data, usable during server-side rendering, updated upon page navigation.
 * Elements use `@connectStore(bookStore)` to stay synchronized with updates.
 */
// Layout and page update their data before rendering. Server and client values remain consistent, unless a key is specified as empty, in which case synchronization to the client is skipped.
export const bookStore = createStore<BookState>(
  { config: __GEM_BOOK_CONFIG__, lang: '', path: '', version: '', site: undefined, doc: undefined },
  undefined,
);
