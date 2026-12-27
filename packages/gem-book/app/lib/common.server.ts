import { execFileSync } from 'node:child_process';
import path from 'node:path';

import { isGitLab } from './site';
import { getUserLink } from './utils';

/** Project directory. In plugins, `src` directories not starting with `.` are relative to this directory. */
export const PROJECT_DIR = __GEM_BOOK_PROJECT_DIR__;

/** Document directory, also the static resources directory */
export const DOCS_DIR = __GEM_BOOK_DOCS_DIR__;

const { displayRank, github, sourceBranch, i18n, versions } = __GEM_BOOK_CONFIG__;

/** Documentation directory. When multilingual is not enabled, it's the document directory. In older versions, the version directory was located under the document directory, e.g. `docs/v1/en`. */
export const getLangDir = (lang: string, version = '') => path.join(DOCS_DIR, version, i18n ? lang : '');

export const toPosix = (file: string) => file.replaceAll(path.sep, '/');

const isInside = (dir: string, file: string) => !path.relative(dir, file).startsWith('..');

/**
 * The path of the document, for example `/guide/001-sort.md`. In older versions, the document path started with a version, for example `/v1/guide/001-sort.md`.
 * Page path and relative links in the document are both based on it.
 */
export const getRelFile = (lang: string, file: string) => {
  const version = versions.find((v) => isInside(getLangDir(lang, v), file));
  return `/${version ? `${version}/` : ''}${toPosix(path.relative(getLangDir(lang, version), file))}`;
};

/** The reverse operation of `getRelFile` */
export const toDocFile = (lang: string, relFile: string) => {
  const [, first, ...rest] = relFile.split('/');
  return versions.includes(first) ? path.join(getLangDir(lang, first), ...rest) : path.join(getLangDir(lang), relFile);
};

/** The file corresponding to the relative path in the document */
export const resolveDocFile = (lang: string, relFile: string, src: string) =>
  toDocFile(lang, path.posix.join(path.posix.dirname(relFile), src));

/** `/guide/001-sort.md` => `/guide/sort`，`/guide/README.md` => `/guide` */
export const toPagePath = (relFile: string) => getUserLink(relFile, displayRank).replace(/(.)\/$/, '$1');

/** `*` matches any character in a name, `**` matches any level of directory */
const globToRegExp = (glob: string) =>
  new RegExp(
    `^${glob
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*\/|\*\*|\*|\?/g, (s) => ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' })[s]!)}$`,
  );

const ignoredList = __GEM_BOOK_IGNORED__.map(globToRegExp);

/**
 * Documents or directories to be ignored; `rel` is the path within a language directory, for example `guide/draft.md`.
 * No rule with `/` matches filenames in any directory; `node_modules` and files starting with `.` are always ignored.
 */
export const isIgnored = (rel: string) => {
  const name = path.posix.basename(rel);
  if (name === 'node_modules' || name.startsWith('.')) return true;
  return __GEM_BOOK_IGNORED__.some((glob, index) => ignoredList[index].test(glob.includes('/') ? rel : name));
};

export const isURL = (s: string) => /^(https?:)?\/\//.test(s);

export const escapeHTML = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export const capitalize = (s: string) => s.replace(/^\w/, (c) => c.toUpperCase());

/** Text in HTML */
export const toText = (html: string) =>
  html
    .replace(/<[^>]*>/g, '')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');

export const git = (...args: string[]) => {
  try {
    return execFileSync('git', args, { cwd: DOCS_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
};

let gitRoot: string | undefined;

/** Path of the file within the Git repository. Empty if the file is not in the repository. */
export function getRepoPath(file: string) {
  gitRoot ??= git('rev-parse', '--show-toplevel');
  return gitRoot && toPosix(path.relative(gitRoot, file));
}

/** Links in GitHub/GitLab, where `type` is `edit`, `commit`, `raw`, etc. */
export const getRepoUrl = (type: string, rest: string) => `${github}${isGitLab() ? '/-' : ''}/${type}/${rest}`;

/** Plugin's `src`: URL, relative to current document (starts with `.`), or relative to project directory */
export function resolveSrc(src: string, lang: string, relFile: string): { url: string } | { file: string } {
  if (isURL(src)) return { url: src };
  if (src.startsWith('.')) return { file: resolveDocFile(lang, relFile, src) };
  return { file: path.join(PROJECT_DIR, applyImportMap(src)) };
}

/** Configure the `importMap` to replace path prefixes, for example, mapping package names to source code directories. */
export function applyImportMap(src: string) {
  const prefix = Object.keys(__GEM_BOOK_IMPORT_MAP__).find((key) => src.startsWith(key));
  return prefix ? __GEM_BOOK_IMPORT_MAP__[prefix] + src.slice(prefix.length) : src;
}

/**
 * Local file URLs in the web page: files in the document directory are static resources. Other files use repository URLs.
 */
export function getFileUrl(file: string) {
  const rel = path.relative(DOCS_DIR, file);
  if (!rel.startsWith('..')) return `/${toPosix(rel)}`;
  const repoPath = github && getRepoPath(file);
  if (!repoPath) return '';
  return isGitLab()
    ? getRepoUrl('raw', `${sourceBranch}/${repoPath}`)
    : `https://raw.githubusercontent.com${new URL(github!).pathname}/${sourceBranch}/${repoPath}`;
}
