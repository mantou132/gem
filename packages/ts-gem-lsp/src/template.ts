import { TextDocument } from '@mantou/vscode-html-languageservice';
import type {
  Node,
  NoSubstitutionTemplateLiteral,
  SourceFile,
  StringLiteral,
  TemplateExpression,
} from 'typescript/ast';
import type { Position, Range } from 'typescript/vscode';

import { ts } from './ts';

const TEMPLATE_TAGS = {
  html: new Set(['html', 'raw', 'h']),
  css: new Set(['css', 'styled']),
};

const SUBSTITUTION_CHAR = '_';

// Only declared styles need to be wrapped in rules for parsing.
const DECLARATIONS_PREFIX = '.parent { ';
const DECLARATIONS_SUFFIX = ' }';

export type TemplateKind = keyof typeof TEMPLATE_TAGS;

type TemplateLiteralNode = NoSubstitutionTemplateLiteral | TemplateExpression;

export function toOffset(text: string, { line, character }: Position) {
  let offset = 0;
  for (let i = 0; i < line; i++) offset = text.indexOf('\n', offset) + 1;
  return offset + character;
}

export function toPosition(text: string, offset: number): Position {
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
  let line = 0;
  for (let i = text.indexOf('\n'); i !== -1 && i < lineStart; i = text.indexOf('\n', i + 1)) line++;
  return { line, character: offset - lineStart };
}

/** The token containing the cursor. Returns the token when the cursor is at the end of the token (e.g. `name|`), consistent with TypeScript. */
export function getTouchingToken(file: SourceFile, offset: number) {
  const token = ts.ast.getTokenAtPosition(file, offset);
  if (offset === 0 || token.getStart(file) !== offset) return token;
  const previous = ts.ast.getTokenAtPosition(file, offset - 1);
  return previous.end === offset ? previous : token;
}

export function findAncestor<T extends Node>(node: Node | undefined, test: (node: Node) => node is T) {
  for (let n = node; n; n = n.parent) if (test(n)) return n;
}

function isTemplateLiteralNode(node: Node): node is TemplateLiteralNode {
  return ts.ast.isNoSubstitutionTemplateLiteral(node) || ts.ast.isTemplateExpression(node);
}

function isCssCall(node: Node) {
  return ts.ast.isCallExpression(node) && ts.ast.isIdentifier(node.expression) && node.expression.text === 'css';
}

/**
 * - html`` raw`` h`` css`` styled``
 * - css(``)
 * - css({ key: `` })
 */
function getTemplateInfo(node: TemplateLiteralNode) {
  const { parent } = node;
  if (ts.ast.isTaggedTemplateExpression(parent) && ts.ast.isIdentifier(parent.tag)) {
    const tagName = parent.tag.text;
    const kind = (Object.keys(TEMPLATE_TAGS) as TemplateKind[]).find((k) => TEMPLATE_TAGS[k].has(tagName));
    return kind && { kind, tagName, declarationsOnly: tagName === 'styled' };
  }
  if (isCssCall(parent)) return { kind: 'css' as const, tagName: 'css', declarationsOnly: false };
  if (
    ts.ast.isPropertyAssignment(parent) &&
    ts.ast.isObjectLiteralExpression(parent.parent) &&
    isCssCall(parent.parent.parent)
  ) {
    return { kind: 'css' as const, tagName: 'css', declarationsOnly: true };
  }
}

/** Position mapping between virtual documents and source files */
export interface VirtualDocument {
  readonly doc: TextDocument;
  readonly fileName: string;
  toVirtualPosition(offset: number): Position;
  toRange(virtualRange: Range): Range;
}

/**
 * Replace interpolations with equal-length placeholders in the virtual document to preserve offsets.
 */
export class Template implements VirtualDocument {
  readonly kind: TemplateKind;
  /** Template tag name, for example `html` `raw` */
  readonly tagName: string;
  readonly node: TemplateLiteralNode;
  readonly file: SourceFile;
  readonly fileName: string;
  readonly doc: TextDocument;
  /** Only declared styles, such as styled`` */
  readonly declarationsOnly: boolean;
  /** The starting offset of the template content in the source file (after the backtick) */
  readonly #start: number;
  readonly #prefix: string;
  /** The scope of interpolation expressions belongs to TypeScript code. */
  readonly #substitutions: [number, number][] = [];

  constructor(file: SourceFile, node: TemplateLiteralNode, info: NonNullable<ReturnType<typeof getTemplateInfo>>) {
    this.file = file;
    this.fileName = file.fileName;
    this.kind = info.kind;
    this.tagName = info.tagName;
    this.node = node;
    this.declarationsOnly = info.declarationsOnly;
    this.#start = node.getStart(file) + 1;
    this.#prefix = info.declarationsOnly ? DECLARATIONS_PREFIX : '';
    const chars = file.text.slice(this.#start, node.end - 1).split('');
    if (ts.ast.isTemplateExpression(node)) {
      let substitutionStart = node.head.end - 2;
      for (const span of node.templateSpans) {
        const substitutionEnd = span.literal.getStart(file) + 1;
        this.#substitutions.push([substitutionStart + 2, substitutionEnd - 1]);
        for (let i = substitutionStart; i < substitutionEnd; i++) {
          if (chars[i - this.#start] !== '\n') chars[i - this.#start] = SUBSTITUTION_CHAR;
        }
        substitutionStart = span.literal.end - 2;
      }
    }
    const suffix = info.declarationsOnly ? DECLARATIONS_SUFFIX : '';
    const text = `${this.#prefix}${chars.join('')}${suffix}`;
    this.doc = TextDocument.create(`gem-template://${this.#start}.${info.kind}`, info.kind, 0, text);
  }

  contains(offset: number) {
    if (offset < this.#start || offset >= this.node.end) return false;
    return !this.#substitutions.some(([start, end]) => offset >= start && offset <= end);
  }

  /** Is there interpolation within the offset range of a virtual document? */
  hasSubstitution(virtualStart: number, virtualEnd: number) {
    const start = this.fromVirtualOffset(virtualStart);
    const end = this.fromVirtualOffset(virtualEnd);
    return this.#substitutions.some(([substitutionStart]) => substitutionStart >= start && substitutionStart < end);
  }

  toVirtualOffset(offset: number) {
    return offset - this.#start + this.#prefix.length;
  }

  fromVirtualOffset(virtualOffset: number) {
    return virtualOffset - this.#prefix.length + this.#start;
  }

  toVirtualPosition(offset: number): Position {
    return this.doc.positionAt(this.toVirtualOffset(offset));
  }

  toPosition(virtualPosition: Position) {
    return toPosition(this.file.text, this.fromVirtualOffset(this.doc.offsetAt(virtualPosition)));
  }

  toRange(virtualRange: Range): Range {
    return { start: this.toPosition(virtualRange.start), end: this.toPosition(virtualRange.end) };
  }

  /** The source file range corresponding to the offset range in the virtual document */
  toRangeFromOffsets(virtualStart: number, virtualEnd: number): Range {
    const { text } = this.file;
    return {
      start: toPosition(text, this.fromVirtualOffset(virtualStart)),
      end: toPosition(text, this.fromVirtualOffset(virtualEnd)),
    };
  }
}

function createTemplate(file: SourceFile, node: Node) {
  if (!isTemplateLiteralNode(node)) return;
  const info = getTemplateInfo(node);
  return info && new Template(file, node, info);
}

export function findTemplates(file: SourceFile, kind: TemplateKind, root: Node = file) {
  const templates: Template[] = [];
  const first = createTemplate(file, root);
  if (first?.kind === kind) templates.push(first);
  root.forEachChild(function visit(node): undefined {
    const template = createTemplate(file, node);
    if (template?.kind === kind) templates.push(template);
    node.forEachChild(visit);
  });
  return templates;
}

export function findTemplate(file: SourceFile, offset: number) {
  const node = findAncestor(ts.ast.getTokenAtPosition(file, offset), isTemplateLiteralNode);
  const template = node && createTemplate(file, node);
  return template?.contains(offset) ? template : undefined;
}

/** The content within the `<style>` tag in an HTML template */
export class EmbeddedDocument implements VirtualDocument {
  readonly doc: TextDocument;
  readonly fileName: string;
  readonly #template: Template;
  /** Starting offset of content in the template virtual document */
  readonly #start: number;

  constructor(template: Template, start: number, end: number, languageId: string) {
    this.#template = template;
    this.#start = start;
    this.fileName = template.fileName;
    const text = template.doc.getText().slice(start, end);
    this.doc = TextDocument.create(`${template.doc.uri}.${start}.${languageId}`, languageId, 0, text);
  }

  toVirtualPosition(offset: number): Position {
    return this.doc.positionAt(this.#template.toVirtualOffset(offset) - this.#start);
  }

  toRange(virtualRange: Range): Range {
    const toOffset = (position: Position) => this.doc.offsetAt(position) + this.#start;
    return this.#template.toRangeFromOffsets(toOffset(virtualRange.start), toOffset(virtualRange.end));
  }
}

// Style values must be wrapped in declarations to be parsed.
const STYLE_VALUE_PREFIX = '.parent { color: ';
const STYLE_VALUE_SUFFIX = ' }';

/** Style values in `styleMap({ key: 'value' })` */
export class StyleValue implements VirtualDocument {
  readonly doc: TextDocument;
  readonly fileName: string;
  readonly #file: SourceFile;
  /** The starting offset of the value (after the quote) in the source file */
  readonly #start: number;

  constructor(file: SourceFile, node: StringLiteral) {
    this.#file = file;
    this.fileName = file.fileName;
    this.#start = node.getStart(file) + 1;
    const text = `${STYLE_VALUE_PREFIX}${file.text.slice(this.#start, node.end - 1)}${STYLE_VALUE_SUFFIX}`;
    this.doc = TextDocument.create(`gem-style-value://${this.#start}.css`, 'css', 0, text);
  }

  toVirtualPosition(offset: number): Position {
    return this.doc.positionAt(offset - this.#start + STYLE_VALUE_PREFIX.length);
  }

  toRange({ start, end }: Range): Range {
    const toSourcePosition = (position: Position) =>
      toPosition(this.#file.text, this.doc.offsetAt(position) - STYLE_VALUE_PREFIX.length + this.#start);
    return { start: toSourcePosition(start), end: toSourcePosition(end) };
  }
}

export function findStyleValues(file: SourceFile) {
  const values: StyleValue[] = [];
  file.forEachChild(function visit(node): undefined {
    if (ts.ast.isCallExpression(node) && ts.ast.isIdentifier(node.expression) && node.expression.text === 'styleMap') {
      const [arg] = node.arguments;
      const properties = arg && ts.ast.isObjectLiteralExpression(arg) ? arg.properties : [];
      for (const p of properties) {
        if (ts.ast.isPropertyAssignment(p) && ts.ast.isStringLiteral(p.initializer)) {
          values.push(new StyleValue(file, p.initializer));
        }
      }
    }
    node.forEachChild(visit);
  });
  return values;
}
