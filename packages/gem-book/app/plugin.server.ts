/// <reference path="./env.d.ts" />

/**
 * The plugin's server-side API (`gem-book/plugin/server`), for code marked with `@server()` and executed only on the server side.
 * The current document is determined by the page of the current request.
 */
import { history } from '@mantou/gem';

import { i18n } from '$gemkit/i18n';
import { getRelFile, resolveSrc as resolve } from './lib/common.server';
import { getDocFile } from './lib/content.server';
import { type MarkdownContext, renderMarkdown as render } from './lib/markdown.server';

export { getGlobal } from './lib/utils';

/** The document for the current page, not a document page, relative to the language directory */
function getContext(): MarkdownContext {
  const lang = i18n.currentLanguage;
  const file = getDocFile(lang, history.getParams().path);
  return { lang, relFile: file ? getRelFile(lang, file) : '/' };
}

/**
 * Parse plugin's `src`: URL, relative to current document (starting with `.`) or project directory file, supports configured `importMap`
 */
export function resolveSrc(src: string): { url: string } | { file: string } {
  const { lang, relFile } = getContext();
  return resolve(src, lang, relFile);
}

/**
 * Render Markdown similarly to document rendering: code highlighting, relative links, server-side plugins, return HTML.
 * Render using `htmlTemplate`, where elements are also server-side renderable.
 */
export async function renderMarkdown(md: string) {
  return (await render(md, getContext())).html;
}
