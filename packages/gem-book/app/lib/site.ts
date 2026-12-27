import type { Content, LinkItem, SidebarItem, Site } from './types';

/** The old version of the page; the latest version is empty, for example `/v1/guide` => `v1` */
export const getVersion = (path: string) =>
  __GEM_BOOK_CONFIG__.versions.find((version) => path === `/${version}` || path.startsWith(`/${version}/`)) || '';

/** Update the path and version in `bookStore` during page rendering to match the page data. */
export const getPathState = (path: string) => ({ path, version: getVersion(path) });

/** Navigation and sidebar for the version of the page */
export const getContent = (site: Site, path: string): Content => {
  const version = getVersion(path);
  return (version && site.versions.find(({ name }) => name === version)) || site;
};

/** Sidebar for current page: show only the `isNav` directory when in that directory. Otherwise, show other documents. */
export function getSidebar({ sections, sidebar }: Pick<Content, 'sections' | 'sidebar'>, path: string) {
  const section = sections.find(({ link }) => path === link || path.startsWith(`${link}/`));
  return section ? section.items : sidebar;
}

/** Links in the sidebar, in display order */
export const flatLinks = (items: SidebarItem[]): LinkItem[] =>
  items.flatMap(({ title, link, children = [] }) => [...(link ? [{ title, link }] : []), ...flatLinks(children)]);

/** The homepage mode, including the homepage from the old version */
export const isHomePage = (path: string) =>
  __GEM_BOOK_CONFIG__.homeMode && (path === '/' || path === `/${getVersion(path)}`);

export const isGitLab = () =>
  !!__GEM_BOOK_CONFIG__.github && !new URL(__GEM_BOOK_CONFIG__.github).host.endsWith('github.com');
