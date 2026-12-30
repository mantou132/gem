import fs from 'node:fs';
import path from 'node:path';

import fm from 'front-matter';
import { marked } from 'marked';
import YAML from 'yaml';

import { defaultLanguage, languages, localizePath } from '$gemkit/i18n';
import {
  capitalize,
  getLangDir,
  getRelFile,
  getRepoPath,
  getRepoUrl,
  git,
  isIgnored,
  isURL,
  toDocFile,
  toPagePath,
  toPosix,
  toText,
} from './common.server';
import type { FrontMatter } from './frontmatter';
// https://developers.google.com/search/docs/advanced/crawling/localized-versions#language-codes
import langNames from './lang.json';
import {
  type MarkdownContext,
  renderInline,
  renderLlmMarkdown,
  renderMarkdown,
  toAssetUrl,
  toMarkdownUrl,
} from './markdown.server';
import { flatLinks, getSidebar, getVersion, isGitLab, isHomePage } from './site';
import { isUntranslated, translate } from './translate.server';
import type { Content, Doc, ExternalLink, Home, LinkItem, SearchItem, Section, SidebarItem, Site } from './types';
import { isIndexFile, normalizeId, parseFilename, parseTitle } from './utils';

const { github, sourceBranch, versions } = __GEM_BOOK_CONFIG__;

const readDirConfig = (dir: string): FrontMatter => {
  const file = path.join(dir, 'config.yml');
  return fs.existsSync(file) ? YAML.parse(fs.readFileSync(file, 'utf8')) || {} : {};
};

const readMd = (file: string) => fm<FrontMatter>(fs.readFileSync(file, 'utf8'));

/**
 * The content of the document uses translation from the document at the same path in the default language if the document contains only a title.
 */
async function getBody(lang: string, file: string, body: string) {
  if (lang === defaultLanguage || !isUntranslated(body)) return body;
  const source = toDocFile(defaultLanguage, getRelFile(lang, file));
  if (!fs.existsSync(source)) return body;
  return translate(readMd(source).body, defaultLanguage, lang);
}

const getTitle = (file: string) => {
  const { attributes, body } = readMd(file);
  const heading = body.match(/^#\s+(.*)$/m)?.[1];
  const title =
    attributes.title ||
    attributes.hero?.title ||
    (heading && parseTitle(heading).text) ||
    parseFilename(path.basename(file, '.md')).title;
  // The title might contain Markdown, for example `` `<dy-button>` ``
  return capitalize(toText(renderInline(title)));
};

type Entry = { name: string; isDir: boolean };

// Index takes priority. When both have numbers, sort by number. Otherwise, directory takes priority, with numbered items preferred. In reverse mode, all except index are reversed.
function compareEntry(a: Entry, b: Entry, reverse = false) {
  if (isIndexFile(a.name)) return -1;
  if (isIndexFile(b.name)) return 1;
  const order = reverse ? -1 : 1;
  const [ra, rb] = [parseFilename(a.name).rank, parseFilename(b.name).rank];
  if (ra && rb) return (parseInt(ra, 10) - parseInt(rb, 10)) * order;
  if (a.isDir !== b.isDir) return (a.isDir ? -1 : 1) * order;
  if (!!ra !== !!rb) return (ra ? -1 : 1) * order;
  return a.name.localeCompare(b.name) * order;
}

interface LangContent {
  sidebar: SidebarItem[];
  sections: Section[];
  nav: LinkItem[];
  /** The key is the page path. */
  files: Map<string, string>;
  /** In frontmatter, a page with `redirect`: the key is the page path, and the value is the destination page path. */
  redirects: Map<string, string>;
}

/** Scan the language directory; `version` refers to the old version, and a full scan is performed each time during development. Simply refresh after adding or removing documentation. */
function scanLang(lang: string, version = ''): LangContent {
  const root = getLangDir(lang, version);
  const files = new Map<string, string>();
  const redirects = new Map<string, string>();
  const sections: Section[] = [];
  const nav: (LinkItem & { order: number })[] = [];

  /** Files in the directory are grouped in the `config.yml` `groups` section; ungrouped files are displayed at the end. */
  const scan = (dir: string): SidebarItem[] => {
    const config = readDirConfig(dir);
    const names = fs.readdirSync(dir);
    if (!config.groups) return scanNames(dir, names, config);
    const rest = new Set(names);
    const grouped = config.groups.flatMap(({ title, members = [] }): SidebarItem[] => {
      members.forEach((member) => rest.delete(member));
      const children = scanNames(
        dir,
        members.filter((member) => fs.existsSync(path.join(dir, member))),
        config,
      );
      // Groups without titles are displayed directly
      if (!title) return children;
      return children.length ? [{ title, children }] : [];
    });
    return [...grouped, ...scanNames(dir, [...rest], config)];
  };

  const scanNames = (dir: string, names: string[], { reverse }: FrontMatter): SidebarItem[] =>
    names
      .filter((name) => !isIgnored(toPosix(path.relative(root, path.join(dir, name)))))
      .map((name) => ({ name, isDir: fs.statSync(path.join(dir, name)).isDirectory() }))
      .filter(({ name, isDir }) => isDir || name.endsWith('.md'))
      .sort((a, b) => compareEntry(a, b, reverse))
      .flatMap((entry): SidebarItem[] => {
        const file = path.join(dir, entry.name);
        const relFile = getRelFile(lang, file);
        // When multilingual feature is not enabled, the old version's directory exists within the new version's directory.
        if (entry.isDir && versions.some((v) => file === getLangDir(lang, v))) return [];
        if (entry.isDir) {
          const { title, sidebarIgnore, isNav, navTitle, navOrder = 100 } = readDirConfig(file);
          const children = scan(file);
          const item = { title: title || capitalize(parseFilename(entry.name).title), children };
          if (sidebarIgnore || !children.length) return [];
          // The `isNav` directory is a standalone section of the documentation, displayed only in the navigation.
          if (isNav) {
            const link = toPagePath(relFile);
            sections.push({ link, items: children });
            // Navigation displays the directory. If no index is present, redirect to the first page.
            const [first] = flatLinks(children);
            if (first.link !== link) redirects.set(link, first.link);
            nav.push({ title: navTitle || item.title, link, order: navOrder });
            return [];
          }
          return [item];
        }
        const { sidebarIgnore, isNav, navTitle, navOrder = 100, redirect } = readMd(file).attributes;
        const link = toPagePath(relFile);
        if (redirect) {
          redirects.set(link, toPagePath(new URL(redirect, `gbp:${relFile}`).pathname));
          return [];
        }
        files.set(link, file);
        const item = { title: getTitle(file), link };
        if (isNav) nav.push({ title: navTitle || item.title, link, order: navOrder });
        // In home mode, the home page is not displayed in the sidebar.
        return sidebarIgnore || isHomePage(link) ? [] : [item];
      });

  // The previous version might not have supported this language.
  const sidebar = fs.existsSync(root) ? scan(root) : [];
  // Redirect to the first page when no homepage exists.
  const home = version ? `/${version}` : '/';
  const [first] = files.keys();
  if (first && !files.has(home) && !redirects.has(home)) redirects.set(home, first);
  nav.sort((a, b) => a.order - b.order);
  return { sidebar, sections, nav: nav.map(({ title, link }) => ({ title, link })), files, redirects };
}

const ICON_LINKS = ['github', 'gitlab', 'twitter', 'discord'];

/** Version navigation and sidebar with navigation including configured site links */
function getContent(lang: string, version = ''): Content {
  const { sidebar, sections, nav } = scanLang(lang, version);
  return { sidebar, sections, nav: [...nav, ...__GEM_BOOK_NAV__.filter(({ link }) => !isURL(link))] };
}

export function getSite(lang: string): Site {
  const { sidebar, sections, nav } = getContent(lang);
  const configNav = __GEM_BOOK_NAV__;
  const links: ExternalLink[] = configNav
    .filter(({ link }) => isURL(link))
    .map(({ title, link }) => {
      const icon = title.toLowerCase();
      return ICON_LINKS.includes(icon) ? { title, link, icon } : { title, link };
    });
  if (github)
    links.push({ title: isGitLab() ? 'GitLab' : 'GitHub', link: github, icon: isGitLab() ? 'gitlab' : 'github' });
  return {
    sidebar,
    sections,
    nav,
    versions: versions.map((name) => ({ name, ...getContent(lang, name) })),
    links,
    langs: __GEM_BOOK_CONFIG__.i18n
      ? languages.map((code) => ({ code, name: langNames[code as keyof typeof langNames] || code }))
      : [],
    footer: renderInline(__GEM_BOOK_FOOTER__),
  };
}

/** Prerendered page paths including redirected pages. Language prefix added by gemkit */
export function getPagePaths(lang: string) {
  return ['', ...versions].flatMap((version) => {
    const { files, redirects } = scanLang(lang, version);
    return [...files.keys(), ...redirects.keys()];
  });
}

export const getRedirect = (lang: string, pagePath: string) =>
  scanLang(lang, getVersion(pagePath)).redirects.get(pagePath);

/** The page corresponding to the old version page in the new version. If it does not exist, defaults to the homepage. */
function getOldVersion(lang: string, pagePath: string): Doc['oldVersion'] {
  const version = getVersion(pagePath);
  if (!version) return;
  const latest = pagePath.slice(version.length + 1) || '/';
  return { name: version, latest: scanLang(lang).files.has(latest) ? latest : '/' };
}

/** Edit link and last modified time read from the local Git repository; uncommitted files have no last modified time. */
function getGitInfo(file: string): Pick<Doc, 'editUrl' | 'lastUpdated'> {
  const repoPath = github && getRepoPath(file);
  if (!repoPath) return {};
  const editUrl = getRepoUrl('edit', `${sourceBranch}/${repoPath}`);
  const [date, hash, message] = git('log', '-1', '--format=%cI%x00%H%x00%s', '--', file).split('\0');
  if (!date) return { editUrl };
  return { editUrl, lastUpdated: { date, message, url: getRepoUrl('commit', hash) } };
}

/** Hero and features descriptions on the homepage are in Markdown format. */
function getHome({ hero, features }: FrontMatter, ctx: MarkdownContext): Home {
  const resolveLink = (link: string) => {
    if (!link.startsWith('.')) return link;
    const { pathname, search, hash } = new URL(link, `gbp:${ctx.relFile}`);
    return toPagePath(pathname) + search + hash;
  };
  return {
    hero: hero && {
      ...hero,
      desc: renderInline(hero.desc),
      actions: hero.actions?.map(({ text, link }) => ({ title: text, link: resolveLink(link) })),
    },
    features: features?.map(({ icon, title, desc, link }) => ({
      // Icons with fewer than 3 characters are emojis.
      icon: icon && [...icon].length > 3 ? toAssetUrl(icon, ctx) : icon,
      title,
      desc: renderInline(desc),
      link: link && resolveLink(link),
    })),
  };
}

/** Document file corresponding to the page */
export const getDocFile = (lang: string, pagePath: string) => scanLang(lang, getVersion(pagePath)).files.get(pagePath);

/** First text segment, at most 160 characters */
function getExcerpt(html: string) {
  const text = toText(html.match(/<p>([\s\S]*?)<\/p>/)?.[1] || '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
}

export async function getDoc(lang: string, pagePath: string): Promise<Doc | undefined> {
  const content = scanLang(lang, getVersion(pagePath));
  const file = content.files.get(pagePath);
  if (!file) return;
  const { attributes, body } = readMd(file);
  const ctx = { lang, relFile: getRelFile(lang, file) };
  const { html, headings } = await renderMarkdown(await getBody(lang, file, body), ctx);
  const links = flatLinks(getSidebar(content, pagePath));
  const index = links.findIndex(({ link }) => link === pagePath);
  return {
    title: getTitle(file),
    html,
    description:
      attributes.description ||
      (attributes.hero?.desc ? toText(renderInline(attributes.hero.desc)) : '') ||
      getExcerpt(html),
    headings,
    home: isHomePage(pagePath) ? getHome(attributes, ctx) : undefined,
    ...getGitInfo(file),
    prev: index > 0 ? links[index - 1] : undefined,
    next: index >= 0 ? links[index + 1] : undefined,
    oldVersion: getOldVersion(lang, pagePath),
  };
}

/** The title of the directory containing each link */
function getDirTitles(items: SidebarItem[], parents: string[] = [], result = new Map<string, string[]>()) {
  for (const { title, link, children } of items) {
    if (link) result.set(link, parents);
    if (children) getDirTitles(children, [...parents, title], result);
  }
  return result;
}

/** Index for local search: each page and secondary heading is an entry, with content as Markdown-rendered text (without plugin expansion) */
export function getSearchIndex(lang: string) {
  const { files, sidebar, sections } = scanLang(lang);
  const dirTitles = getDirTitles([...sidebar, ...sections.flatMap(({ items }) => items)]);
  const result: SearchItem[] = [];
  for (const [link, file] of files) {
    const pageTitle = getTitle(file);
    const titles = [...(dirTitles.get(link) || []), pageTitle];
    if (titles.length < 2) titles.unshift(__GEM_BOOK_CONFIG__.title);
    const path = localizePath(lang, link);
    let current: SearchItem = { id: path, titles, content: '', type: `lvl${titles.length - 1}` };
    result.push(current);
    for (const token of marked.lexer(readMd(file).body)) {
      if (token.type === 'heading' && token.depth === 1) continue;
      const text = toText(token.type === 'heading' ? renderInline(token.text) : marked.parser([token]));
      if (token.type === 'heading' && token.depth === 2) {
        const { text: heading, customId } = parseTitle(text);
        current = {
          id: `${path}#${normalizeId(customId || heading)}`,
          titles: [...titles, heading],
          content: '',
          type: 'content',
        };
        result.push(current);
      } else {
        current.content += `${text}\n`;
      }
    }
  }
  return result;
}

/** Sidebar links are grouped by top-level directory, with top-level links appearing first. */
function groupLinks(items: SidebarItem[]) {
  const top = items.filter(({ link }) => link) as LinkItem[];
  const groups = items
    .filter(({ children }) => children)
    .map(({ title, children = [] }) => ({ title, links: flatLinks(children) }));
  return top.length ? [{ title: '', links: top }, ...groups] : groups;
}

/**
 * File `llms.txt` contains links to all pages, `llms-full.txt` contains the full content of all pages.
 * Each page's Markdown has plugins expanded, keyed by URL.
 */
export async function getLlms(lang: string) {
  const { files, sidebar, sections } = scanLang(lang);
  const pages: Record<string, string> = {};
  const ignored = new Set<string>();
  for (const [link, file] of files) {
    const { attributes, body: rawBody } = readMd(file);
    if (attributes.llmsIgnore) {
      ignored.add(link);
      continue;
    }
    const body = await getBody(lang, file, rawBody);
    const content = await renderLlmMarkdown(body, { lang, relFile: getRelFile(lang, file) });
    // The homepage of the home mode might not have a top-level heading.
    pages[toMarkdownUrl(lang, link)] = /^#\s/m.test(content) ? content : `# ${getTitle(file)}\n\n${content}`;
  }
  const lines = [`# ${__GEM_BOOK_CONFIG__.title}`, ''];
  const desc = files.has('/') && readMd(files.get('/')!).attributes.hero?.desc;
  if (desc) lines.push(`> ${toText(renderInline(desc))}`, '');
  for (const { title, links } of groupLinks([...sidebar, ...sections.flatMap(({ items }) => items)])) {
    const visible = links.filter((item) => !ignored.has(item.link));
    if (!visible.length) continue;
    if (title) lines.push(`## ${title}`, '');
    lines.push(...visible.map((item) => `- [${item.title}](${toMarkdownUrl(lang, item.link)})`), '');
  }
  return { index: lines.join('\n'), full: Object.values(pages).join('\n\n'), pages };
}
