import type { Node as HtmlNode } from '@mantou/vscode-html-languageservice';
import { getLanguageService } from '@mantou/vscode-html-languageservice';
import type { ClassDeclaration, Node, SourceFile } from 'typescript/ast';
import type { Project } from 'typescript/async';
import type { Location, Range } from 'typescript/vscode';

import type { CssService } from './css';
import type { ElementIndex } from './elements';
import { getElementNode, getTagFromDecorator } from './elements';
import { getElementSelectors, getElementStyles } from './styles';
import type { Template } from './template';
import { findAncestor, findTemplate, findTemplates, getTouchingToken, toPosition } from './template';
import { ts } from './ts';

const htmlLs = getLanguageService();

/** Class name without `.` , ID with `#` */
export interface ClassNameRef {
  name: string;
  range: Range;
}

function isElementClass(node: Node): node is ClassDeclaration {
  return ts.ast.isClassDeclaration(node) && !!getTagFromDecorator(node);
}

function forEachHtmlNode(nodes: HtmlNode[], fn: (node: HtmlNode) => void) {
  for (const node of nodes) {
    fn(node);
    forEachHtmlNode(node.children, fn);
  }
}

/** Extract class names from HTML `class` and `id` attributes, skipping interpolations. */
function getAttrClassNames(template: Template) {
  const result: (ClassNameRef & { start: number; end: number })[] = [];
  forEachHtmlNode(htmlLs.parseHTMLDocument(template.doc).roots, (node) => {
    for (const attr of ['class', 'id'] as const) {
      const info = node.attributesMap.get(attr);
      if (!info?.value) continue;
      // Property values start from after `=`.
      const valueStart = info.end + 1;
      for (const { 0: word, index } of info.value.matchAll(/[\w-]+/g)) {
        if (/^_+$/.test(word)) continue;
        const start = valueStart + index;
        const end = start + word.length;
        result.push({
          name: attr === 'id' ? `#${word}` : word,
          range: template.toRangeFromOffsets(start, end),
          start,
          end,
        });
      }
    }
  });
  return result;
}

function stringContentRange(file: SourceFile, node: Node) {
  const quote = ts.ast.isStringLiteral(node) ? 1 : 0;
  const start = node.getStart(file) + quote;
  return { start: toPosition(file.text, start), end: toPosition(file.text, node.end - quote) };
}

/** The key in `classMap({ key })` */
function getClassMapKeyNodes(root: Node) {
  const keys: Node[] = [];
  root.forEachChild(function visit(node): undefined {
    if (ts.ast.isCallExpression(node) && ts.ast.isIdentifier(node.expression) && node.expression.text === 'classMap') {
      const [obj] = node.arguments;
      if (obj && ts.ast.isObjectLiteralExpression(obj)) {
        for (const prop of obj.properties) {
          if ('name' in prop && prop.name && (ts.ast.isIdentifier(prop.name) || ts.ast.isStringLiteral(prop.name))) {
            keys.push(prop.name);
          }
        }
      }
    }
    node.forEachChild(visit);
  });
  return keys;
}

/** Places where class name is used in the Element class: HTML template `class` and `id` attribute values, and keys in `classMap` */
export function findClassNameUsages(element: ClassDeclaration): (ClassNameRef & { uri: string })[] {
  const file = element.getSourceFile();
  const uri = ts.api.fileNameToDocumentURI(file.fileName);
  const attrs = findTemplates(file, 'html', element).flatMap(getAttrClassNames);
  const keys = getClassMapKeyNodes(element).map((node) => ({
    name: (node as { text: string } & Node).text,
    range: stringContentRange(file, node),
  }));
  return [...attrs, ...keys].map(({ name, range }) => ({ name, range, uri }));
}

/** Class name at the cursor: HTML template `class` or `id` attribute value, or key in `classMap` */
export function findClassNameAt(file: SourceFile, offset: number) {
  const template = findTemplate(file, offset);
  if (template?.kind === 'html') {
    const vOffset = template.toVirtualOffset(offset);
    const ref = getAttrClassNames(template).find(({ start, end }) => vOffset >= start && vOffset <= end);
    const element = findAncestor(template.node, isElementClass);
    return ref && element && { name: ref.name, range: ref.range, element };
  }
  const token = getTouchingToken(file, offset);
  if (!ts.ast.isIdentifier(token) && !ts.ast.isStringLiteral(token)) return;
  const isKey = getClassMapKeyNodes(file).includes(token);
  const element = findAncestor(token, isElementClass);
  if (!isKey || !element) return;
  return { name: token.text, range: stringContentRange(file, token), element };
}

/** Selector for the class name in element styling */
export async function findClassNameSelectors(
  project: Project,
  element: ClassDeclaration,
  name: string,
  css: CssService,
): Promise<Location[]> {
  const selectors = await getElementSelectors(project, element, css);
  return selectors
    .filter((selector) => selector.name === name)
    .map(({ template, start, end }) => ({
      uri: ts.api.fileNameToDocumentURI(template.fileName),
      range: template.toRangeFromOffsets(start, end),
    }));
}

/** Elements using this style template */
export async function findElementsUsingStyle(project: Project, style: Template, index: ElementIndex) {
  const elements = await index.get(project);
  const nodes = await Promise.all(
    [...elements.values()].filter((ref) => !ref.isDep).map((ref) => getElementNode(project, ref)),
  );
  const result: ClassDeclaration[] = [];
  for (const node of nodes) {
    if (!node) continue;
    const styles = await getElementStyles(project, node);
    if (styles.some((s) => s.fileName === style.fileName && s.node.pos === style.node.pos)) result.push(node);
  }
  return result;
}
