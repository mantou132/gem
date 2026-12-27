import type { Node, ObjectLiteralExpression, SourceFile } from 'typescript/ast';
import type { Project } from 'typescript/async';

import { findAncestor } from './template';
import { ts } from './ts';

/** The function returns an object literal `() => ({ | })` `return { | }` */
function isReturnObject(node: ObjectLiteralExpression) {
  const { parent } = node;
  return (
    ts.ast.isReturnStatement(parent) ||
    (ts.ast.isParenthesizedExpression(parent) && ts.ast.isArrowFunction(parent.parent) && parent.parent.body === parent)
  );
}

/** Return the positions in the object where input keys are allowed */
function findReturnObject(file: SourceFile, offset: number) {
  const obj = findAncestor(ts.ast.getTokenAtPosition(file, offset), ts.ast.isObjectLiteralExpression);
  if (!obj || !isReturnObject(obj)) return;
  const inInitializer = obj.properties.some(
    (p) => ts.ast.isPropertyAssignment(p) && offset > p.initializer.getStart(file) && offset <= p.initializer.end,
  );
  return inInitializer ? undefined : obj;
}

/** The decorated member. The returned object in a nested function is not the subject. */
function findDecoratedMember(obj: Node) {
  for (let node = obj.parent; node; node = node.parent) {
    if (ts.ast.isPropertyDeclaration(node) || ts.ast.isMethodDeclaration(node)) return node;
    const isFunction =
      (ts.ast.isArrowFunction(node) || ts.ast.isFunctionExpression(node)) && !ts.ast.isPropertyDeclaration(node.parent);
    if (
      isFunction ||
      ts.ast.isFunctionDeclaration(node) ||
      ts.ast.isClassDeclaration(node) ||
      ts.ast.isClassExpression(node)
    )
      return;
  }
}

/**
 * `@theme() #update = () => ({ | })` where the key refers to the theme created by `createDecoratorTheme({ ... })`
 */
export async function getThemeKeys(project: Project, file: SourceFile, offset: number) {
  const obj = findReturnObject(file, offset);
  const member = obj && findDecoratedMember(obj);
  if (!obj || !member) return;
  const { checker } = project;
  for (const modifier of member.modifiers ?? []) {
    if (!ts.ast.isDecorator(modifier) || !ts.ast.isCallExpression(modifier.expression)) continue;
    let symbol = await checker.getSymbolAtLocation(modifier.expression.expression);
    if (symbol && symbol.flags & ts.api.SymbolFlags.Alias) symbol = await checker.getAliasedSymbol(symbol);
    const declaration = await symbol?.valueDeclaration?.resolve(project);
    const init = declaration && ts.ast.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
    const isTheme =
      init &&
      ts.ast.isCallExpression(init) &&
      ts.ast.isIdentifier(init.expression) &&
      init.expression.text === 'createDecoratorTheme';
    const [param] = isTheme ? init.arguments : [];
    if (!param) continue;
    const props = await (await checker.getTypeAtLocation(param)).getApparentProperties();
    const used = new Set(obj.properties.map((p) => ('name' in p && p.name ? p.name.getText(file) : '')));
    return props.map((prop) => prop.name).filter((name) => !used.has(name));
  }
}

/**
 * Members of type `never` in member access completion, for example `state.|`
 */
export async function getNeverMembers(project: Project, file: SourceFile, offset: number) {
  // Skip already entered identifier
  let dot = offset;
  while (dot > 0 && /[\w$#]/.test(file.text[dot - 1])) dot--;
  if (file.text[dot - 1] !== '.') return;
  const access = ts.ast.getTokenAtPosition(file, dot - 1).parent;
  if (!access || !ts.ast.isPropertyAccessExpression(access)) return;
  const { checker } = project;
  const props = await (await checker.getTypeAtLocation(access.expression)).getApparentProperties();
  if (!props.length) return;
  const types = await checker.getTypeOfSymbol(props);
  return new Set(props.filter((_, i) => types[i].flags & ts.api.TypeFlags.Never).map((prop) => prop.name));
}
