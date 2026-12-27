import { camelToKebabCase } from '@mantou/gem/lib/utils';
import type { IAttributeData } from '@mantou/vscode-html-languageservice';
import { getDefaultHTMLDataProvider } from '@mantou/vscode-html-languageservice';
import type { ClassDeclaration, Identifier, Node, PropertyDeclaration, SourceFile } from 'typescript/ast';
import type { Project, Symbol as TsSymbol, Type } from 'typescript/async';

import { ts } from './ts';

const defaultDataProvider = getDefaultHTMLDataProvider();

const DEFAULT_ELEMENT_DEFINE_RULES = {
  'Duoyun*Element': 'dy-*',
  '*Element': '*',
};

// The declaration file in dependencies does not have decorators. Infer tag name from class name.
export class ElementDefineRules {
  #map = new Map<RegExp, string>();

  constructor(rules: Record<string, string> = {}) {
    Object.entries({ ...DEFAULT_ELEMENT_DEFINE_RULES, ...rules }).forEach(([classNamePattern, tagPattern]) => {
      this.#map.set(new RegExp(classNamePattern.replace('*', '(.*)')), tagPattern.replace('*', '$1'));
    });
  }

  findTag(className: string) {
    for (const [reg, replaceStr] of this.#map) {
      if (reg.exec(className)) return camelToKebabCase(className.replace(reg, replaceStr));
    }
  }
}

export function isDepFile(fileName: string) {
  return ['/node_modules/', '/dist/', '.d.ts'].some((s) => fileName.includes(s));
}

export function getDecoratorNames(node: Node) {
  const names: string[] = [];
  for (const modifier of (node as ClassDeclaration).modifiers ?? []) {
    if (!ts.ast.isDecorator(modifier)) continue;
    const callee = ts.ast.isCallExpression(modifier.expression) ? modifier.expression.expression : modifier.expression;
    if (ts.ast.isIdentifier(callee)) names.push(callee.text);
  }
  return names;
}

export function getTagFromDecorator(node: ClassDeclaration) {
  for (const modifier of node.modifiers ?? []) {
    if (!ts.ast.isDecorator(modifier) || !ts.ast.isCallExpression(modifier.expression)) continue;
    const { expression, arguments: args } = modifier.expression;
    if (
      ts.ast.isIdentifier(expression) &&
      expression.text === 'customElement' &&
      args[0] &&
      ts.ast.isStringLiteral(args[0])
    ) {
      return args[0].text;
    }
  }
}

/** For cross-snapshot usage, store only pure data. When used, retrieve nodes from the current snapshot. */
export interface ElementRef {
  tag: string;
  fileName: string;
  className: string;
  isDep: boolean;
}

export interface ElementData {
  node: ClassDeclaration;
  description: string;
  attributes: IAttributeData[];
  /** The value of the literal union type corresponding to the property name */
  values: Map<string, string[]>;
}

// The built-in lib file from the compiler does not define elements. Skip them to reduce transmission.
const isLibFile = (fileName: string) => /\/lib\.[\w.]+\.d\.ts$/.test(fileName);

const isDefineCallee = (node: Node) =>
  ts.ast.isIdentifier(node)
    ? node.text === 'defineElement'
    : ts.ast.isPropertyAccessExpression(node) &&
      ts.ast.isIdentifier(node.expression) &&
      node.expression.text === 'customElements' &&
      node.name.text === 'define';

/** The element class name corresponding to the tag name defined by `customElements.define('tag', Cls)` and gemkit's `defineElement('tag', Cls)` */
function getDefinedTags(file: SourceFile) {
  const tags = new Map<string, string>();
  // The declaration file has no function calls
  if (file.isDeclarationFile) return tags;
  file.forEachChild(function visit(node): undefined {
    if (ts.ast.isCallExpression(node) && isDefineCallee(node.expression)) {
      const [tag, cls] = node.arguments;
      if (tag && cls && ts.ast.isStringLiteral(tag) && ts.ast.isIdentifier(cls)) tags.set(cls.text, tag.text);
    }
    node.forEachChild(visit);
  });
  return tags;
}

function findElementRefs(file: SourceFile, rules: ElementDefineRules) {
  const isDep = isDepFile(file.fileName);
  const definedTags = getDefinedTags(file);
  return file.statements.flatMap((node): ElementRef[] => {
    if (!ts.ast.isClassDeclaration(node) || !node.name) return [];
    const tag =
      getTagFromDecorator(node) ??
      definedTags.get(node.name.text) ??
      (isDep ? rules.findTag(node.name.text) : undefined);
    return tag ? [{ tag, fileName: file.fileName, className: node.name.text, isDep }] : [];
  });
}

interface ProjectElements {
  /** Elements defined in the file */
  files: Map<string, ElementRef[]>;
  elements: Map<string, ElementRef>;
  /** Modified file URI */
  changed: Set<string>;
  /** Serial update to avoid concurrent requests from performing duplicate scans */
  queue: Promise<unknown>;
}

/**
 * All elements defined in the project
 *
 * Host calls `invalidate` when files are modified. Each request re-scans only the modified and newly added files.
 */
export class ElementIndex {
  #getRules: () => ElementDefineRules;
  #rules?: ElementDefineRules;
  #projects = new Map<string, ProjectElements>();

  constructor(getRules: () => ElementDefineRules) {
    this.#getRules = getRules;
  }

  /** Scan all resources when URI is not provided. */
  invalidate(uri?: string) {
    if (uri === undefined) return this.#projects.clear();
    for (const state of this.#projects.values()) state.changed.add(uri);
  }

  get(project: Project) {
    const rules = this.#getRules();
    if (rules !== this.#rules) {
      this.#rules = rules;
      this.#projects.clear();
    }
    let state = this.#projects.get(project.id);
    if (!state) {
      state = { files: new Map(), elements: new Map(), changed: new Set(), queue: Promise.resolve() };
      this.#projects.set(project.id, state);
    }
    const result = state.queue.then(() => this.#update(project, state, rules));
    state.queue = result.catch(() => {});
    return result;
  }

  async #update(project: Project, state: ProjectElements, rules: ElementDefineRules) {
    const changed = new Set([...state.changed].map((uri) => ts.api.documentURIToFileName(uri)));
    state.changed.clear();
    const fileNames = (await project.program.getSourceFileNames()).filter((name) => !isLibFile(name));
    const current = new Set<string>(fileNames);
    const removed = [...state.files.keys()].filter((name) => !current.has(name));
    const stale = fileNames.filter((name) => !state.files.has(name) || changed.has(name));
    if (!removed.length && !stale.length) return state.elements;

    for (const name of removed) state.files.delete(name);
    const files = await Promise.all(stale.map((name) => project.program.getSourceFile(name)));
    stale.forEach((name, i) => state.files.set(name, files[i] ? findElementRefs(files[i], rules) : []));
    state.elements = new Map([...state.files.values()].flat().map((ref) => [ref.tag, ref]));
    return state.elements;
  }
}

async function getUnionValues(type: Type) {
  if (!ts.api.isUnionType(type)) return;
  const types = await type.getTypes();
  return types.filter(ts.api.isLiteralType).map((t) => String(t.value));
}

const BUILT_IN_ATTRIBUTES: IAttributeData[] = [
  { name: 'v-if', description: 'Similar to vue `v-if`' },
  { name: 'v-else-if', description: 'Similar to vue `v-else-if`' },
  { name: 'v-else', description: 'Similar to vue `v-else`', valueSet: 'v' },
];

const BUILT_IN_ATTRS_AND_EVENTS = defaultDataProvider
  .provideAttributes('div')
  .map((e) => ({ ...e, name: e.name.replace(/^on/, '@') }));

export function getBuiltInAttributes() {
  return [...BUILT_IN_ATTRIBUTES, ...BUILT_IN_ATTRS_AND_EVENTS];
}

/** Retrieve element class declarations from the current snapshot */
export async function getElementNode(project: Project, ref: ElementRef) {
  const file = await project.program.getSourceFile(ref.fileName);
  return file?.statements.find(
    (s): s is ClassDeclaration & { name: Identifier } => ts.ast.isClassDeclaration(s) && s.name?.text === ref.className,
  );
}

export interface ElementType {
  type: Type;
  symbol?: TsSymbol;
  isBuiltIn: boolean;
  isSVG: boolean;
}

async function getTagNameMapType(project: Project, location: SourceFile, name: string) {
  const symbol = await project.checker.resolveName(name, ts.api.SymbolFlags.Interface, location);
  return symbol && project.checker.getDeclaredTypeOfSymbol(symbol);
}

/**
 * The element type corresponding to the tag, using built-in elements from `HTMLElementTagNameMap` and `SVGElementTagNameMap` in the lib.
 */
export async function resolveElementType(
  project: Project,
  location: SourceFile,
  elements: Map<string, ElementRef>,
  tag: string,
): Promise<ElementType | undefined> {
  const { checker } = project;
  const ref = elements.get(tag);
  if (ref) {
    const node = await getElementNode(project, ref);
    if (!node) return;
    const [type, symbol] = await Promise.all([
      checker.getTypeAtLocation(node.name),
      checker.getSymbolAtLocation(node.name),
    ]);
    return { type, symbol, isBuiltIn: false, isSVG: false };
  }
  for (const [mapName, isSVG] of [
    ['HTMLElementTagNameMap', false],
    ['SVGElementTagNameMap', true],
  ] as const) {
    const mapType = await getTagNameMapType(project, location, mapName);
    const type = mapType && (await checker.getTypeOfPropertyOfType(mapType, tag));
    if (type) return { type, symbol: await type.getSymbol(), isBuiltIn: true, isSVG };
  }
}

export async function getElementData(project: Project, ref: ElementRef): Promise<ElementData | undefined> {
  const node = await getElementNode(project, ref);
  if (!node) return;

  const { checker } = project;
  const [classSymbol, classType, stringType, numberType, booleanType] = await Promise.all([
    checker.getSymbolAtLocation(node.name),
    checker.getTypeAtLocation(node.name),
    checker.getStringType(),
    checker.getNumberType(),
    checker.getBooleanType(),
  ]);
  // There are hundreds of properties inherited from the DOM interface. Fetching declared nodes requires transferring the lib file, so we first apply node type filtering.
  const props = (await classType.getApparentProperties()).filter(
    (prop) => prop.valueDeclaration?.kind === ts.ast.SyntaxKind.PropertyDeclaration,
  );
  const declarations = await Promise.all(props.map((prop) => prop.valueDeclaration!.resolve(project)));

  const propEntries = props
    .map((prop, i) => ({ prop, declaration: declarations[i] }))
    .filter((e): e is { prop: TsSymbol; declaration: PropertyDeclaration } => {
      const { declaration } = e;
      return (
        !!declaration &&
        ts.ast.isPropertyDeclaration(declaration) &&
        (ref.isDep || !!getDecoratorNames(declaration).length)
      );
    });

  const attributes: IAttributeData[] = [...BUILT_IN_ATTRIBUTES];
  const values = new Map<string, string[]>();
  await Promise.all(
    propEntries.map(async ({ prop, declaration }) => {
      const [type, description] = await Promise.all([
        declaration.type && checker.getTypeFromTypeNode(declaration.type),
        prop.getDocumentationComment(checker),
      ]);
      const unionValues = type && (await getUnionValues(type));
      const { name } = prop;
      if (unionValues) values.set(name, unionValues);
      if (type?.id === booleanType.id) {
        // Generally a boolean attribute
        attributes.push({ name, description, valueSet: 'v' }, { name: `?${name}`, description });
      } else if (type?.id === stringType.id || type?.id === numberType.id || unionValues) {
        // Generally an attribute
        attributes.push({ name, description });
      }
      if (declaration.type?.getText().startsWith('Emitter')) {
        // Custom event
        attributes.push({ name: `@${camelToKebabCase(name)}`, description });
      } else {
        // All other properties can be assigned using `.`
        attributes.push({ name: `.${name}`, description });
      }
    }),
  );
  // Add native global events
  attributes.push(...BUILT_IN_ATTRS_AND_EVENTS.filter((e) => e.name.startsWith('@')));

  const description = classSymbol ? await classSymbol.getDocumentationComment(checker) : '';
  return { node, description, attributes, values };
}
