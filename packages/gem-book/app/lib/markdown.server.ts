import fs from 'node:fs';
import path from 'node:path';

import fm from 'front-matter';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import { marked, Renderer, type Token, type Tokens } from 'marked';

import { localizePath } from '$gemkit/i18n';
import { renderApi } from './api.server';
import {
  escapeHTML,
  getFileUrl,
  getRelFile,
  isURL,
  PROJECT_DIR,
  resolveDocFile,
  resolveSrc,
  toPagePath,
  toPosix,
  toText,
} from './common.server';
import { getParts, getRanges } from './ranges';
import type { Heading } from './types';
import { getGlobal, normalizeId, parseTitle } from './utils';

/** The currently rendered document; `relFile` is the path within the language directory. */
export interface MarkdownContext {
  lang: string;
  relFile: string;
}

// Aliases for languages (e.g. `ts`, `sh`, `html`, `yml`) are provided by highlight.js
Object.entries({ bash, css, diff, javascript, json, markdown, typescript, xml, yaml }).forEach(([name, lang]) =>
  hljs.registerLanguage(name, lang),
);

/** Server-side code highlighting. Escape only for languages not supported */
const highlightCode = (code: string, lang: string) =>
  hljs.getLanguage(lang) ? hljs.highlight(code, { language: lang }).value : escapeHTML(code);

/** Omitted lines, show one line between ranges */
const GAP_LINE = '⋯';

interface CodeOptions {
  lang?: string;
  filename?: string;
  /** `active` is the file displayed by default in the code group; `hidden` is not displayed in the code group. */
  status?: string;
  /** Highlight the line with the same format as `range` */
  highlight?: string;
  /** Show only some lines along with line numbers; format follows `getRanges` */
  range?: string;
}

/** Code block, highlighted by the server. Line numbers and highlighted lines rendered by `<gem-book-code>`. */
function renderCode(code: string, { lang = '', filename = '', status = '', highlight = '', range = '' }: CodeOptions) {
  const lines = code.replace(/\r?\n$/, '').split(/\r?\n/);
  const { parts, lineNumbersParts } = getParts(lines, getRanges(range, lines));
  // Display the original line number for each shown line. Omit lines with number 0.
  const shown = lineNumbersParts.flatMap((numbers, index) => (index ? [0, ...numbers] : numbers));
  const highlights = new Set(
    highlight
      ? getRanges(highlight, lines).flatMap(([start, end]) =>
          Array.from({ length: end - start + 1 }, (_, i) => start + i),
        )
      : [],
  );
  const attrs = {
    lang,
    filename,
    status,
    // The serial number of the displayed row
    highlight: shown.flatMap((line, index) => (highlights.has(line) ? index + 1 : [])).join(','),
    linenumbers: range ? shown.map((line) => line || '').join(',') : '',
  };
  const content = parts.map((part) => highlightCode(part, lang)).join(`\n<span class="gap">${GAP_LINE}</span>\n`);
  return `<gem-book-code${toAttrs(attrs)}><pre><code>${content}</code></pre></gem-book-code>`;
}

const toAttrs = (attrs: Record<string, string>) =>
  Object.entries(attrs)
    .filter(([, value]) => value)
    .map(([name, value]) => ` ${name}="${escapeHTML(value)}"`)
    .join('');

const parseAttrs = (s: string) =>
  Object.fromEntries([...s.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(([, name, value = '']) => [name, value]));

/** Resources in the document with relative paths, such as images */
export const toAssetUrl = (src: string, { lang, relFile }: MarkdownContext) =>
  isURL(src) || src.startsWith('/') ? src : getFileUrl(resolveDocFile(lang, relFile, src));

function createRenderer({ lang, relFile }: MarkdownContext, headings: Heading[]) {
  const renderer = new Renderer();

  renderer.heading = (fullText, level) => {
    // # heading {#custom-id}, Markdown syntax within custom ID is rendered, so parsing is performed from text
    const { text: plainText, customId } = parseTitle(toText(fullText));
    const text = fullText.replace(/\s*\{#.*\}\s*$/s, '');
    const id = normalizeId(customId || plainText);
    headings.push({ level, id, text: plainText });
    return `<h${level} id="${id}">${text}<a class="anchor" aria-hidden="true" href="#${id}"></a></h${level}>`;
  };

  // GitHub's prompt syntax `> [!NOTE]`
  renderer.blockquote = (quote) => {
    let type = '';
    const content = quote.replace(/^<p>\[!(.*)\]/, (_, $1) => {
      type = $1;
      return `<p class="title">${$1}</p><p>`;
    });
    return `<blockquote class="${type.toLowerCase()}">${content}</blockquote>`;
  };

  const { table } = renderer;
  renderer.table = (header, body) => `<div class="table-wrap">${table.call(renderer, header, body)}</div>`;

  // ```lang filename status highlight
  renderer.code = (code, infoString = '') => {
    const [codeLang, ...rest] = infoString.split(/\s+/);
    const highlight = rest.length && /^[-\d,]+$/.test(rest.at(-1)!) ? rest.pop() : '';
    const [filename, status] = rest;
    return renderCode(code, { lang: codeLang, filename, status, highlight });
  };

  renderer.image = (href, title, text) =>
    `<img src="${toAssetUrl(href, { lang, relFile })}" alt="${escapeHTML(text)}" title="${escapeHTML(title || '')}" loading="lazy">`;

  renderer.link = (href, title, text) => {
    if (href.startsWith('.')) {
      const { pathname, hash } = new URL(href, `gbp:${relFile}`);
      return `<gem-link class="link" path="${toPagePath(pathname)}" hash="${hash}">${text}</gem-link>`;
    }
    const target = isURL(href) ? ' target="_blank"' : '';
    return `<a class="link" href="${href}" title="${escapeHTML(title || '')}"${target}>${text}</a>`;
  };

  return renderer;
}

const htmlToken = (text: string): Tokens.HTML => ({ type: 'html', block: true, pre: false, raw: text, text });

/** Convert path relative to document (starting with `.`) to path relative to project directory */
const toProjectPath = (src: string, { lang, relFile }: MarkdownContext) =>
  src.startsWith('.') ? toPosix(path.relative(PROJECT_DIR, resolveDocFile(lang, relFile, src))) : src;

/** Convert plugin relative paths to paths relative to the project directory, enabling usage within documents that include plugins. */
function rewriteSrc(tokens: Token[], ctx: MarkdownContext) {
  marked.walkTokens(tokens, (token) => {
    if (token.type !== 'html') return;
    token.text = token.text.replace(
      /(<gbp-[\w-]+\b(?:[^>"]|"[^"]*")*?\ssrc=")([^"]*)"/g,
      (_: string, start: string, src: string) => `${start}${toProjectPath(src, ctx)}"`,
    );
  });
}

/** Convert relative links in included documents to links relative to the current document. */
function rebaseLinks(tokens: Token[], from: string, to: string) {
  marked.walkTokens(tokens, (token) => {
    if ((token.type !== 'link' && token.type !== 'image') || !token.href.startsWith('.')) return;
    const { pathname, search, hash } = new URL(token.href, `gbp:${from}`);
    const rel = path.posix.relative(path.posix.dirname(to), pathname);
    token.href = `${rel.startsWith('.') ? rel : `./${rel}`}${search}${hash}`;
  });
}

async function readSrc(src: string) {
  const resolved = resolveSrc(src, '', '/');
  if ('file' in resolved) return { text: fs.readFileSync(resolved.file, 'utf8'), file: resolved.file };
  const res = await fetch(resolved.url);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return { text: await res.text() };
}

const selectLines = (text: string, range = '') => {
  if (!range) return text;
  const lines = text.split(/\r?\n/);
  return getParts(lines, getRanges(range, lines)).parts.join('\n');
};

const MEDIA_TYPES = { img: /(a?png|jpe?g|gif|webp|avif|svg)$/, video: /(mp4|webm)$/, audio: /(mp3|ogg|wav)$/ };

/** A server-side rendering plugin that expands into Markdown tokens */
const plugins: Record<string, (attrs: Record<string, string>, ctx: MarkdownContext) => Promise<Token[]>> = {
  /** Includes other Markdown documents. Titles appear in the table of contents. */
  include: async ({ src, range }, ctx) => {
    const { text, file } = await readSrc(src);
    const relFile = file ? getRelFile(ctx.lang, file) : ctx.relFile;
    const tokens = await expandTokens(marked.lexer(selectLines(fm(text).body, range)), { ...ctx, relFile });
    rebaseLinks(tokens, relFile, ctx.relFile);
    return tokens;
  },
  /** Display file content */
  raw: async ({ src, codelang, range, highlight }) => {
    const { text } = await readSrc(src);
    const lang = codelang || src.split('?')[0].split('.').pop() || '';
    return [htmlToken(renderCode(text, { lang, filename: src, range, highlight }))];
  },
  /** API documentation for elements and modules */
  api: async ({ src, name, headinglevel }) => {
    const resolved = resolveSrc(src, '', '/');
    if (!('file' in resolved)) throw new Error('only supports local file');
    return marked.lexer(renderApi(resolved.file, { name, headingLevel: Number(headinglevel) || 3 }));
  },
  /** Images, videos, and audio */
  media: async ({ src, type, width = '', height = '' }) => {
    const resolved = resolveSrc(src, '', '/');
    const url = 'url' in resolved ? resolved.url : getFileUrl(resolved.file);
    const ext = src.split('?')[0].split('.').pop() || '';
    const mediaType = type || Object.entries(MEDIA_TYPES).find(([, reg]) => reg.test(ext))?.[0];
    const attrs = toAttrs({ class: 'media', src: url, width, height });
    switch (mediaType) {
      case 'img':
        return [htmlToken(`<img${attrs} alt="" loading="lazy">`)];
      case 'video':
      case 'audio':
        return [htmlToken(`<${mediaType}${attrs} controls></${mediaType}>`)];
      default:
        throw new Error(`unknown media type: ${src}`);
    }
  },
};

// The property value may contain `>`, for example `range="[!NOTE]->"`
const PLUGIN_REG = /^\s*<gbp-([\w-]+)\b((?:[^>"]|"[^"]*")*)>\s*(?:<\/gbp-\1>)?\s*$/;
/** A paragraph containing only a custom element (e.g., a plugin), such as when start and end tags appear on the same line. */
const ELEMENT_PARAGRAPH_REG = /^\s*<([a-z][\w]*-[\w-]*)\b[\s\S]*<\/\1>\s*$/;
const EXAMPLE_OPEN_REG = /^\s*<gbp-example\b((?:[^>"]|"[^"]*")*)>\s*$/;
const EXAMPLE_CLOSE_REG = /^\s*<\/gbp-example>\s*$/;

/**
 * Expand the exclusive one-line server-side plugin (code blocks will not be processed).
 * Convert the JSON block inside `<gbp-example>` into attributes so that element rendering does not require reading child elements.
 */
async function expandTokens(tokens: Token[], ctx: MarkdownContext): Promise<Token[]> {
  rewriteSrc(tokens, ctx);
  const result: Token[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    // When start and end tags are on the same line, it's not an HTML block but merely the paragraph of the element.
    const isBlock = (token.type === 'html' && token.block) || token.type === 'paragraph';
    if (!isBlock) {
      result.push(token);
      continue;
    }
    const [, name, attrs] = token.raw.match(PLUGIN_REG) || [];
    if (name && name in plugins) {
      try {
        const pluginAttrs = parseAttrs(attrs);
        if (pluginAttrs.src) pluginAttrs.src = toProjectPath(pluginAttrs.src, ctx);
        result.push(...(await plugins[name](pluginAttrs, ctx)));
      } catch (err) {
        result.push(htmlToken(`<p class="plugin-error">gbp-${name}: ${escapeHTML(String(err))}</p>`));
      }
      continue;
    }
    // Do not place it inside `<p>`, otherwise when child elements like `<div>` are present, the browser's DOM and template parsing will differ, causing hydration to fail.
    if (token.type === 'paragraph' && ELEMENT_PARAGRAPH_REG.test(token.raw)) {
      result.push(htmlToken(token.raw));
      continue;
    }
    const exampleAttrs = token.raw.match(EXAMPLE_OPEN_REG)?.[1];
    const [code, close] = tokens.slice(i + 1).filter((e) => e.type !== 'space');
    if (
      exampleAttrs !== undefined &&
      code?.type === 'code' &&
      close?.type === 'html' &&
      EXAMPLE_CLOSE_REG.test(close.text)
    ) {
      result.push(htmlToken(`<gbp-example${exampleAttrs} examples="${escapeHTML(code.text)}"></gbp-example>\n`));
      i = tokens.indexOf(close);
      continue;
    }
    result.push(token);
  }
  return result;
}

/** Code blocks in child elements are assigned to named slots. During element rendering, no reading of child elements is required. */
function slotCodes(content: string, extraAttrs = '') {
  const files: { filename: string; status: string }[] = [];
  const html = content.replace(/<gem-book-code\b([^>]*)>/g, (_, attrs: string) => {
    const { filename = '', status = '' } = parseAttrs(attrs);
    const slot = files.push({ filename, status }) - 1;
    return `<gem-book-code${attrs} slot="${slot}" headless${extraAttrs}>`;
  });
  return { html, files: escapeHTML(JSON.stringify(files)) };
}

/** Global variable */
const GBP_VAR_REG = /<gbp-var>([^<]*)<\/gbp-var>/g;

/** Post-processing plugin */
const postProcess = (html: string) =>
  html
    // URL or local module registration name (path relative to project directory)
    .replace(/(<gbp-import\b(?:[^>"]|"[^"]*")*?\ssrc=")([^"]*)"/g, (_, start, src: string) => {
      const resolved = resolveSrc(src, '', '/');
      return `${start}${'url' in resolved ? resolved.url : toPosix(path.relative(PROJECT_DIR, resolved.file))}"`;
    })
    .replace(GBP_VAR_REG, (_, name: string) => escapeHTML(getGlobal(name)))
    .replace(
      /<gbp-code-group\b((?:[^>"]|"[^"]*")*)>([\s\S]*?)<\/gbp-code-group>/g,
      (_, attrs: string, content: string) => {
        const { html: slotted, files } = slotCodes(content);
        return `<gbp-code-group${attrs} files="${files}">${slotted}</gbp-code-group>`;
      },
    )
    // The code can be edited.
    .replace(/<gbp-sandpack\b((?:[^>"]|"[^"]*")*)>([\s\S]*?)<\/gbp-sandpack>/g, (_, attrs: string, content: string) => {
      const { html: slotted, files } = slotCodes(content, ' editable');
      return `<gbp-sandpack${attrs} files="${files}">${slotted}</gbp-sandpack>`;
    });

export async function renderMarkdown(md: string, ctx: MarkdownContext) {
  const headings: Heading[] = [];
  const tokens = await expandTokens(marked.lexer(md), ctx);
  const html = postProcess(marked.parser(tokens, { renderer: createRenderer(ctx, headings) }));
  return { html, headings, tokens };
}

export const renderInline = (s = '') => marked.parseInline(s, { async: false }) as string;

/** The Markdown path of the page, for example `/en/guide/sort.md`, with the homepage at `/en/index.md` */
export const toMarkdownUrl = (lang: string, pagePath: string) =>
  `${localizePath(lang, pagePath).replace(/\/$/, '')}${pagePath === '/' ? '/index' : ''}.md`;

/** Plugin expansion result for LLM in Markdown format */
const markdownPlugins: Record<string, (attrs: Record<string, string>, ctx: MarkdownContext) => Promise<string>> = {
  include: async ({ src, range }, ctx) => {
    const { text, file } = await readSrc(src);
    const relFile = file ? getRelFile(ctx.lang, file) : ctx.relFile;
    return renderLlmMarkdown(selectLines(fm(text).body, range), { ...ctx, relFile });
  },
  raw: async ({ src, codelang, range }) => {
    const { text } = await readSrc(src);
    const lang = codelang || src.split('?')[0].split('.').pop() || '';
    return `\`\`\`${lang} ${src}\n${selectLines(text, range).replace(/\r?\n$/, '')}\n\`\`\`\n`;
  },
  api: async ({ src, name, headinglevel }) => {
    const resolved = resolveSrc(src, '', '/');
    if (!('file' in resolved)) throw new Error('only supports local file');
    return renderApi(resolved.file, { name, headingLevel: Number(headinglevel) || 3 });
  },
  media: async ({ src }) => {
    const resolved = resolveSrc(src, '', '/');
    return `![](${'url' in resolved ? resolved.url : getFileUrl(resolved.file)})\n`;
  },
};

/** Only remove HTML of plugin element tags, such as `<gbp-example>`, `</gbp-sandpack>`, when passing to the LLM. */
const PLUGIN_TAGS_REG = /^\s*(<\/?gbp-[\w-]+\b(?:[^>"]|"[^"]*")*>\s*)+$/;

/**
 * Markdown for LLM: Expand the server-side plugin, remove other plugin elements (retain only the code blocks).
 * Convert relative links to page Markdown addresses, resources to URLs
 */
export async function renderLlmMarkdown(md: string, ctx: MarkdownContext): Promise<string> {
  const toUrl = (href: string) => {
    if (!href.startsWith('.')) return href;
    const { pathname, hash } = new URL(href, `gbp:${ctx.relFile}`);
    return pathname.endsWith('.md') ? `${toMarkdownUrl(ctx.lang, toPagePath(pathname))}${hash}` : toAssetUrl(href, ctx);
  };
  let result = '';
  for (const token of marked.lexer(md)) {
    const isBlock = (token.type === 'html' && token.block) || token.type === 'paragraph';
    const [, name, attrs] = (isBlock && token.raw.match(PLUGIN_REG)) || [];
    if (name && name in markdownPlugins) {
      const pluginAttrs = parseAttrs(attrs);
      if (pluginAttrs.src) pluginAttrs.src = toProjectPath(pluginAttrs.src, ctx);
      result += `${await markdownPlugins[name](pluginAttrs, ctx).catch(() => '')}\n`;
    } else if (isBlock && PLUGIN_TAGS_REG.test(token.raw)) {
    } else if (token.type === 'code') {
      result += token.raw;
    } else {
      result += token.raw
        .replace(/(\]\()(\.[^)\s]*)/g, (_, start: string, href: string) => start + toUrl(href))
        .replace(GBP_VAR_REG, (_, name: string) => getGlobal(name));
    }
  }
  return result;
}
