import type { ClassDeclaration, Node, ObjectLiteralExpression, SourceFile } from 'typescript/ast';
import type { Project } from 'typescript/async';

import type { CssService } from './css';
import { getTagFromDecorator } from './elements';
import type { Template } from './template';
import { findAncestor, findTemplates } from './template';
import { ts } from './ts';

/** The class of the element containing the template */
export function getElementClass(template: Template) {
  return findAncestor(template.node, (node): node is ClassDeclaration => {
    return ts.ast.isClassDeclaration(node) && !!getTagFromDecorator(node);
  });
}

/** Variable reference resolved to its initial value, possibly defined in another file. */
async function resolveStyleExpression(project: Project, node: Node): Promise<Node | undefined> {
  if (!ts.ast.isIdentifier(node)) return node;
  const { checker } = project;
  let symbol = await checker.getSymbolAtLocation(node);
  // Import from other modules
  if (symbol && symbol.flags & ts.api.SymbolFlags.Alias) symbol = await checker.getAliasedSymbol(symbol);
  const declaration = await symbol?.valueDeclaration?.resolve(project);
  if (!declaration || !ts.ast.isVariableDeclaration(declaration) || !declaration.initializer) return;
  return resolveStyleExpression(project, declaration.initializer);
}

/**
 * Style templates used via `@adoptedStyle` do not support retrieving inherited class styles.
 */
export async function getElementStyles(project: Project, element: ClassDeclaration) {
  const args = (element.modifiers ?? []).flatMap((modifier) => {
    if (!ts.ast.isDecorator(modifier) || !ts.ast.isCallExpression(modifier.expression)) return [];
    const { expression, arguments: args } = modifier.expression;
    return ts.ast.isIdentifier(expression) && expression.text === 'adoptedStyle' && args[0] ? [args[0]] : [];
  });
  const expressions = await Promise.all(args.map((arg) => resolveStyleExpression(project, arg)));
  return expressions.flatMap((expression) =>
    expression ? findTemplates(expression.getSourceFile(), 'css', expression) : [],
  );
}

/** Class and ID names (with `#`) in element styles, where the value is the position of the selector in the style template */
export async function getElementSelectors(project: Project, element: ClassDeclaration, css: CssService) {
  const styles = await getElementStyles(project, element);
  return styles.flatMap((template) => css.classIdSelectors(template).map((selector) => ({ ...selector, template })));
}

/** The positions where keys can be input in `classMap({ | })` */
export function findClassMapObject(file: SourceFile, offset: number) {
  const token = ts.ast.getTokenAtPosition(file, offset);
  const obj = findAncestor(token, ts.ast.isObjectLiteralExpression) as ObjectLiteralExpression | undefined;
  const call = obj?.parent;
  if (!obj || !call || !ts.ast.isCallExpression(call) || !ts.ast.isIdentifier(call.expression)) return;
  if (call.expression.text !== 'classMap') return;
  // Not a key in the value
  const inInitializer = obj.properties.some(
    (p) => ts.ast.isPropertyAssignment(p) && offset > p.initializer.getStart(file) && offset <= p.initializer.end,
  );
  return inInitializer ? undefined : obj;
}

/** Class names not yet used in element styles */
export async function getClassMapKeys(project: Project, file: SourceFile, offset: number, css: CssService) {
  const obj = findClassMapObject(file, offset);
  const element = obj && findAncestor(obj, (node): node is ClassDeclaration => ts.ast.isClassDeclaration(node));
  if (!obj || !element) return;
  const used = new Set(
    obj.properties.map((p) => ('name' in p && p.name ? p.name.getText(file).replace(/^['"]|['"]$/g, '') : '')),
  );
  const selectors = await getElementSelectors(project, element, css);
  return [...new Set(selectors.map(({ name }) => name))].filter((name) => !name.startsWith('#') && !used.has(name));
}
