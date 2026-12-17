import { camelToKebabCase, kebabToCamelCase } from '@mantou/gem/lib/utils';
import type { HTMLDocument, Node as HtmlNode } from '@mantou/vscode-html-languageservice';
import { getLanguageService } from '@mantou/vscode-html-languageservice';
import type { ClassDeclaration, Identifier, MethodSignatureDeclaration, Node, SourceFile } from 'typescript/ast';
import type { Checker, Project, Symbol as TsSymbol, Type } from 'typescript/async';
import type { CodeAction, Diagnostic } from 'typescript/vscode';

import type { GemConfiguration } from './configuration';
import type { ElementRef, ElementType } from './elements';
import { getDecoratorNames, getElementNode, getTagFromDecorator, isDepFile, resolveElementType } from './elements';
import type { Template } from './template';
import { findAncestor, toOffset, toPosition } from './template';
import { ts } from './ts';

const SOURCE = 'gem';
const SUBSTITUTION_CHAR = '_';

export enum DiagnosticCode {
  UnknownTag = 101,
  UnknownProp,
  PropTypeError,
  PropSyntaxError,
  Deprecated,
  NoStyleTag,
  DecoratorSyntaxError,
  SuggestionClassName,
  SuggestionPropOptional,
  SuggestionPropName,
  SsrRestriction,
  // 和 ts-gem-plugin 保持一致
  AttrFormatError = 2552,
}

enum Severity {
  Warning = 2,
  Hint = 4,
}

/** 诊断的 `data` 会在代码操作请求中传回，用于生成修复 */
export type AttrFormatData = { replacement: string };

const UNNECESSARY_TAG = 1;
const DEPRECATED_TAG = 2;

// 未使用的声明：`'xx' is declared but its value is never read.` 等
const UNUSED_CODES = new Set([6133, 6138, 6196]);

const htmlLs = getLanguageService();

// 其他内置元素的属性由 `DiagnosticContext.getPropName` 按小写匹配
const buildInElementNoGlobalAttrPropMap = new Map([
  // <input> list: string
  ['list', 'ariaLabelledby'],
]);

const globalAttrPropMap = new Map([['contenteditable', 'contentEditable']]);

const globalEnumeratedBooleanAttr = new Map([
  ['draggable', []],
  ['spellcheck', []],
  ['contenteditable', ['plaintext-only']],
]);

const stringProps = new Set([
  'class',
  'style',
  'part',
  'exportparts',
  'accesskey',
  'xmlns',
  'viewBox',
  'ariaLabelledby',
]);

const ariaBooleanProps = new Set([
  'ariaAtomic',
  'ariaBusy',
  'ariaChecked',
  'ariaDisabled',
  'ariaExpanded',
  'ariaGrabbed',
  'ariaHidden',
  'ariaModal',
  'ariaMultiline',
  'ariaMultiselectable',
  'ariaReadonly',
  'ariaRequired',
  'ariaPressed',
  'ariaSelected',
]);

/** 从属性键值字符串上解析出不包含装饰符的名称 */
function parseAttrName(text: string) {
  const attr = text.split('=')[0];
  const decorated = attr.charCodeAt(0) < 65;
  return { attr: decorated ? attr.slice(1) : attr, decorate: decorated ? attr[0] : '' };
}

function getPropName(attr: string, isBuiltIn: boolean) {
  if (attr.startsWith('data-')) return attr;
  return (
    globalAttrPropMap.get(attr) ||
    (isBuiltIn ? buildInElementNoGlobalAttrPropMap.get(attr) : undefined) ||
    kebabToCamelCase(attr)
  );
}

function getPrevSibling(vHtml: HTMLDocument, node: HtmlNode) {
  const siblings = node.parent?.children ?? vHtml.roots;
  return siblings[siblings.indexOf(node) - 1];
}

function forEachHtmlNode(roots: HtmlNode[], fn: (node: HtmlNode) => void) {
  for (const node of roots) {
    fn(node);
    forEachHtmlNode(node.children, fn);
  }
}

/**
 * API 没有 `getUnionType`，用候选类型列表表示联合类型：可赋值给其中任意一个即可
 */
type TypeList = Type[];

async function isAssignableToAny(checker: Checker, source: Type, targets: TypeList): Promise<boolean> {
  if (ts.api.isUnionType(source)) {
    const types = await source.getTypes();
    const results = await Promise.all(types.map((t) => isAssignableToAny(checker, t, targets)));
    return results.every(Boolean);
  }
  const results = await Promise.all(targets.map((target) => checker.isTypeAssignableTo(source, target)));
  return results.some(Boolean);
}

async function getLiteralValues(type: Type) {
  if (ts.api.isLiteralType(type)) return [String(type.value)];
  if (!ts.api.isUnionType(type)) return [];
  return (await type.getTypes()).filter(ts.api.isLiteralType).map((t) => String(t.value));
}

type DiagnosticElementType = ElementType & { deprecated: boolean };

/** 单次诊断中共享的类型和元素信息 */
class DiagnosticContext {
  readonly project: Project;
  readonly checker: Checker;
  readonly file: SourceFile;
  #elements: Map<string, ElementRef>;
  #elementTypes = new Map<string, Promise<DiagnosticElementType | undefined>>();
  #primitive?: Promise<Record<'string' | 'number' | 'boolean' | 'undefined' | 'null' | 'any', Type>>;

  #lightTemplateElements = new Map<string, Promise<boolean>>();
  #builtInPropNames = new Map<Type, Promise<Map<string, string>>>();
  #fallbackEventListeners = new Map<Type, Promise<Type>>();
  #eventParamTypes = new Map<Type, Promise<Type | undefined>>();

  readonly strict: boolean;
  readonly ssr: boolean;

  constructor(
    project: Project,
    file: SourceFile,
    elements: Map<string, ElementRef>,
    { strict, ssr }: GemConfiguration,
  ) {
    this.strict = strict;
    this.ssr = ssr;
    this.project = project;
    this.checker = project.checker;
    this.file = file;
    this.#elements = elements;
  }

  hasElement(tag: string) {
    return this.#elements.has(tag);
  }

  get primitive() {
    const { checker } = this;
    this.#primitive ??= Promise.all([
      checker.getStringType(),
      checker.getNumberType(),
      checker.getBooleanType(),
      checker.getUndefinedType(),
      checker.getNullType(),
      checker.getAnyType(),
    ]).then(([string, number, boolean, undefinedType, nullType, any]) => ({
      string,
      number,
      boolean,
      undefined: undefinedType,
      null: nullType,
      any,
    }));
    return this.#primitive;
  }

  async #isDeprecated(symbol: TsSymbol | undefined) {
    if (!symbol) return false;
    const tags = await symbol.getJsDocTags(this.checker);
    return tags.some(({ name }) => name === 'deprecated');
  }

  /** HTML 属性名不区分大小写，内置元素的属性名是驼峰式的，例如 `maxlength` 对应 `maxLength` */
  async getPropName({ type, isBuiltIn, isSVG }: DiagnosticElementType, attr: string) {
    const propName = getPropName(attr, isBuiltIn);
    if (!isBuiltIn || isSVG || propName !== attr) return propName;
    let names = this.#builtInPropNames.get(type);
    if (!names) {
      names = type.getProperties().then((props) => new Map(props.map(({ name }) => [name.toLowerCase(), name])));
      this.#builtInPropNames.set(type, names);
    }
    return (await names).get(attr) ?? propName;
  }

  async isPropDeprecated(type: Type, propName: string) {
    return this.#isDeprecated(await type.getProperty(propName));
  }

  /** 有模板的 Light DOM 元素 */
  isLightTemplateElement(tag: string) {
    let result = this.#lightTemplateElements.get(tag);
    if (!result) {
      result = this.#resolveLightTemplateElement(tag);
      this.#lightTemplateElements.set(tag, result);
    }
    return result;
  }

  /** `@shadow()` 和 `@template()` 都会被继承，依赖中的声明文件没有装饰器，基类无法确认时不检查 */
  async #resolveLightTemplateElement(tag: string) {
    const ref = this.#elements.get(tag);
    let node: ClassDeclaration | undefined = ref && !ref.isDep ? await getElementNode(this.project, ref) : undefined;
    let hasTemplate = false;
    while (node) {
      if (getDecoratorNames(node).includes('shadow')) return false;
      hasTemplate ||= node.members.some((member) => getDecoratorNames(member).includes('template'));
      const extendsClause = node.heritageClauses?.find((e) => e.token === ts.ast.SyntaxKind.ExtendsKeyword);
      const [heritage] = extendsClause?.types ?? [];
      const base = heritage && ts.ast.isExpressionWithTypeArguments(heritage) ? heritage.expression : undefined;
      if (!base || !ts.ast.isIdentifier(base)) return false;
      if (base.text === 'GemElement') return hasTemplate;
      node = await this.#resolveClass(base);
    }
    return false;
  }

  async #resolveClass(name: Identifier) {
    let symbol = await this.checker.getSymbolAtLocation(name);
    if (symbol && symbol.flags & ts.api.SymbolFlags.Alias) symbol = await this.checker.getAliasedSymbol(symbol);
    const handle = symbol?.valueDeclaration;
    if (!handle || isDepFile(handle.path)) return;
    const declaration = await handle.resolve(this.project);
    return declaration && ts.ast.isClassDeclaration(declaration) ? declaration : undefined;
  }

  getElementType(tag: string) {
    let result = this.#elementTypes.get(tag);
    if (!result) {
      result = this.#resolveElementType(tag);
      this.#elementTypes.set(tag, result);
    }
    return result;
  }

  async #resolveElementType(tag: string): Promise<DiagnosticElementType | undefined> {
    const elementType = await resolveElementType(this.project, this.file, this.#elements, tag);
    if (!elementType) return;
    const deprecated = !elementType.isBuiltIn && (await this.#isDeprecated(elementType.symbol));
    return { ...elementType, deprecated };
  }

  async #getEmitterListenerType(propType: Type | undefined) {
    // `Emitter` 签名中类型参数 `_Listener` 的默认值
    const [signature] = (await (await propType?.getNonNullableType())?.getCallSignatures()) ?? [];
    const [typeParameter] = (await signature?.getTypeParameters()) ?? [];
    return typeParameter && (await this.checker.getDefaultFromTypeParameter(typeParameter));
  }

  #getFallbackEventListenerType(classType: Type) {
    let result = this.#fallbackEventListeners.get(classType);
    if (!result) {
      result = (async () => {
        const addEventListener = await classType.getProperty('addEventListener');
        const declarations = await Promise.all(
          (addEventListener?.declarations ?? []).map((handle) => handle.resolve(this.project)),
        );
        const declaration = declarations.find(
          (decl): decl is MethodSignatureDeclaration =>
            !!decl && ts.ast.isMethodSignatureDeclaration(decl) && !decl.typeParameters,
        );
        const listener = declaration?.parameters[1];
        return listener ? this.checker.getTypeAtLocation(listener) : (await this.primitive).any;
      })();
      this.#fallbackEventListeners.set(classType, result);
    }
    return result;
  }

  #getEventParamType(listenerType: Type) {
    let result = this.#eventParamTypes.get(listenerType);
    if (!result) {
      result = (async () => {
        const types = ts.api.isUnionType(listenerType) ? await listenerType.getTypes() : [listenerType];
        for (const t of types) {
          const [sig] = await t.getCallSignatures();
          if (sig?.parameters.length) return this.checker.getParameterType(sig, 0);
        }
      })();
      this.#eventParamTypes.set(listenerType, result);
    }
    return result;
  }

  /** 非 `@emitter` 事件允许更具体的事件子类型参数（如 `MouseEvent` / `InputEvent` / `CustomEvent<T>`） */
  async isCompatibleEventHandler(spanType: Type, listenerType: Type): Promise<boolean> {
    const eventType = await this.#getEventParamType(listenerType);
    if (!eventType) return false;
    const isSubtypeCallable = async (t: Type): Promise<boolean> => {
      for (const sig of await t.getCallSignatures()) {
        const params = await sig.getParameters();
        if (!params.length) return true;
        const extra = sig.hasRestParameter ? params.slice(1, -1) : params.slice(1);
        if (extra.some((p) => !(p.flags & ts.api.SymbolFlags.Optional))) continue;
        if (await this.checker.isTypeAssignableTo(await this.checker.getParameterType(sig, 0), eventType)) return true;
      }
      return false;
    };
    if (!ts.api.isUnionType(spanType)) return isSubtypeCallable(spanType);
    const primitive = await this.primitive;
    const results = await Promise.all(
      (await spanType.getTypes()).map(
        async (t) =>
          (await isAssignableToAny(this.checker, t, [listenerType, primitive.undefined])) ||
          (await isSubtypeCallable(t)),
      ),
    );
    return results.every(Boolean);
  }

  async getPropTypes(
    elementType: DiagnosticElementType,
    propName: string,
    decorate: string,
  ): Promise<{ types: TypeList; isFallbackEvent?: boolean } | undefined> {
    const primitive = await this.primitive;
    if (propName.startsWith('data-') || stringProps.has(propName)) return { types: [primitive.string] };
    if (propName === 'tabindex') return { types: [primitive.number] };
    if (ariaBooleanProps.has(propName)) return { types: [primitive.string, primitive.boolean, primitive.undefined] };
    const propType = await this.checker.getTypeOfPropertyOfType(elementType.type, propName);
    if (decorate !== '@') {
      if (!propType) return;
      // SVG 特性值是字符串或数字，而非 DOM 属性上的 `SVGAnimated*` 对象
      if (elementType.isSVG && decorate === '' && (await propType.getSymbol())?.name.startsWith('SVGAnimated')) {
        return { types: [primitive.string, primitive.number] };
      }
      return { types: [propType] };
    }
    const emitterListener = await this.#getEmitterListenerType(propType);
    if (emitterListener) return { types: [emitterListener, primitive.undefined] };
    return {
      types: [await this.#getFallbackEventListenerType(elementType.type), primitive.undefined],
      isFallbackEvent: true,
    };
  }

  /** 属性值插值表达式的类型 */
  async getSpanType(template: Template, attrNameEnd: number) {
    // 跳过 `="${`
    const token = ts.ast.getTokenAtPosition(this.file, template.fromVirtualOffset(attrNameEnd + 4));
    const span = findAncestor(token, ts.ast.isTemplateSpan);
    return span && this.checker.getTypeAtLocation(span.expression);
  }
}

async function checkAttribute(
  ctx: DiagnosticContext,
  template: Template,
  vHtml: HTMLDocument,
  node: HtmlNode,
  elementType: DiagnosticElementType,
  attributeName: string,
  { value, start, end }: { value: string | null; start: number; end: number },
): Promise<Diagnostic[]> {
  const { checker } = ctx;
  const primitive = await ctx.primitive;
  const hasValueSpan =
    !!value?.startsWith(SUBSTITUTION_CHAR) ||
    !!value?.startsWith(`"${SUBSTITUTION_CHAR}`) ||
    !!value?.startsWith(`'${SUBSTITUTION_CHAR}`);
  const { attr, decorate } = parseAttrName(attributeName);
  const propName = await ctx.getPropName(elementType, attr);
  const [propInfo, deprecated] = await Promise.all([
    ctx.getPropTypes(elementType, propName, decorate),
    ctx.isPropDeprecated(elementType.type, propName),
  ]);
  const propTypes = propInfo?.types;
  const range = template.toRangeFromOffsets(start, end);
  const result: Diagnostic[] = [];

  if (deprecated) {
    result.push({
      range,
      severity: Severity.Hint,
      tags: [DEPRECATED_TAG],
      code: DiagnosticCode.Deprecated,
      source: SOURCE,
      message: `Deprecated prop '${attr}'`,
    });
  }

  const typeText = propTypes?.length === 1 ? await checker.typeToString(propTypes[0]) : undefined;
  const report = (code = DiagnosticCode.PropTypeError, message?: string, data?: AttrFormatData) => {
    result.push({
      range,
      severity: Severity.Warning,
      code,
      source: SOURCE,
      message:
        message ?? (typeText ? `'${attributeName}' not satisfied '${typeText}'` : `'${attributeName}' type error`),
      data,
    });
    return result;
  };

  if (template.tagName === 'raw') {
    if (decorate) return report(DiagnosticCode.PropSyntaxError, `Raw HTML templates only support attributes`);
    if (value?.startsWith(SUBSTITUTION_CHAR)) {
      return report(
        DiagnosticCode.PropSyntaxError,
        `Please wrap the raw html template attribute value with "" to avoid parsing errors when the value is an empty string`,
      );
    }
  }

  if (attributeName === 'v-else-if' || attributeName === 'v-else') {
    const prev = getPrevSibling(vHtml, node);
    if (!prev?.attributesMap.has('v-if') && !prev?.attributesMap.has('v-else-if')) {
      return report(DiagnosticCode.PropSyntaxError, `'${attr}' syntax error`);
    }
  }

  if (attributeName === 'v-if' || attributeName === 'v-else-if') {
    const spanType = hasValueSpan && (await ctx.getSpanType(template, end));
    if (!spanType || (ctx.strict && !(await checker.isTypeAssignableTo(spanType, primitive.boolean)))) report();
    return result;
  }

  if (attributeName === 'v-else') {
    if (value !== null) report();
    return result;
  }

  // SVG 大小写敏感
  if (!elementType.isSVG && decorate === '' && attributeName !== camelToKebabCase(attr)) {
    // <my-element myProp="xx">
    const suggestion = elementType.isBuiltIn ? attr.toLowerCase() : camelToKebabCase(attr);
    return report(DiagnosticCode.AttrFormatError, `Consider using '${suggestion}'`, { replacement: suggestion });
  }

  if (!propTypes) {
    // SVG 元素有很多 css 属性，所以不检查
    if (!elementType.isSVG && decorate !== '@') {
      // <div unknown>
      report(DiagnosticCode.UnknownProp, `Unknown property '${attr}'`);
    }
    return result;
  }

  const enumeratedValues = globalEnumeratedBooleanAttr.get(attr);
  if (enumeratedValues && (decorate === '?' || value === null)) {
    // <div ?draggable=${xx}> <div draggable>
    return report(DiagnosticCode.PropSyntaxError, `Consider using '${camelToKebabCase(attr)}', must has value`);
  }

  if (value === null) {
    if (decorate) {
      // <div ?hidden>
      report(DiagnosticCode.PropSyntaxError, `Consider using '${camelToKebabCase(attr)}'`);
    } else if (!(await isAssignableToAny(checker, primitive.boolean, propTypes))) {
      // <div class>
      report();
    }
    return result;
  }

  if (hasValueSpan) {
    // `raw` 模板中带引号的插值按 JS 字符串拼接处理，不做单插值类型校验
    if (template.tagName === 'raw') return result;
    const spanType = await ctx.getSpanType(template, end);
    if (!spanType) return result;
    switch (decorate) {
      case '?':
        // <div ?hidden=${"string"}>
        if (!(await isAssignableToAny(checker, spanType, [primitive.boolean, primitive.undefined, primitive.null]))) {
          report();
        }
        return result;
      case '.':
        // <div .hidden=${"string"}>
        if (!(await isAssignableToAny(checker, spanType, propTypes))) report();
        return result;
      case '@':
        // <div @keydown=${"string"}>
        if (
          !(await isAssignableToAny(checker, spanType, propTypes)) &&
          !(propInfo?.isFallbackEvent && (await ctx.isCompatibleEventHandler(spanType, propTypes[0])))
        ) {
          report();
        }
        return result;
      default: {
        // <div hidden=${"string"}>
        const nullable = [...propTypes, primitive.null, primitive.undefined];
        if (
          !(await isAssignableToAny(checker, spanType, nullable)) &&
          (!(await isAssignableToAny(checker, primitive.string, propTypes)) ||
            !(await checker.isTypeAssignableTo(spanType, primitive.string)))
        ) {
          report();
        }
        return result;
      }
    }
  }

  const valueLetter = value.startsWith('"') || value.startsWith("'") ? value.slice(1, -1) : value;
  if (decorate) {
    // <div ?hidden="">
    return report(DiagnosticCode.PropSyntaxError, `Consider using '${camelToKebabCase(attr)}'`);
  }
  if (enumeratedValues) {
    const values = ['true', 'false', ...enumeratedValues];
    // <div draggable="string">
    if (!values.includes(valueLetter)) report(DiagnosticCode.PropTypeError, `Must be ${values.join(', ')}`);
    return result;
  }
  // 静态值可以是字符串、数字或者字面量类型中的值
  const isNumber = valueLetter !== '' && !Number.isNaN(Number(valueLetter));
  const literalValues = (await Promise.all(propTypes.map(getLiteralValues))).flat();
  const valid =
    literalValues.includes(valueLetter) ||
    (await isAssignableToAny(checker, primitive.string, propTypes)) ||
    (isNumber && (await isAssignableToAny(checker, primitive.number, propTypes)));
  // <div innerText="">
  if (!valid) report();
  return result;
}

async function checkNode(
  ctx: DiagnosticContext,
  template: Template,
  vHtml: HTMLDocument,
  node: HtmlNode,
): Promise<Diagnostic[]> {
  const tag = node.tag!;
  const tagRange = (start: number) => template.toRangeFromOffsets(start, start + tag.length);

  if (ctx.strict && template.tagName !== 'raw' && tag === 'style') {
    return [
      {
        range: tagRange(node.start + 1),
        severity: Severity.Warning,
        code: DiagnosticCode.NoStyleTag,
        source: SOURCE,
        message: `Use 'adoptedStyle' or 'createDecoratorTheme' instead of the style tag`,
      },
    ];
  }

  // 检查自定义元素是否定义
  if (tag.includes('-') && !ctx.hasElement(tag)) {
    return [
      {
        range: tagRange(node.start + 1),
        severity: Severity.Warning,
        code: DiagnosticCode.UnknownTag,
        source: SOURCE,
        message: `Unknown element tag '${tag}'`,
      },
    ];
  }

  const elementType = await ctx.getElementType(tag);
  if (!elementType) return [];

  const result: Diagnostic[] = [];
  if (ctx.ssr && (await ctx.isLightTemplateElement(tag))) {
    // 自闭合或者没有闭合的标签没有 `endTagStart`
    const content = node.endTagStart ? template.doc.getText().slice(node.startTagEnd, node.endTagStart) : '';
    if (content.trim()) {
      result.push({
        range: tagRange(node.start + 1),
        severity: Severity.Warning,
        code: DiagnosticCode.SsrRestriction,
        source: SOURCE,
        message: 'Children of Light DOM element with a template are not hydrated, use Shadow DOM and `<slot>` instead',
      });
    }
  }
  // 检查元素是否弃用
  if (elementType.deprecated) {
    for (const start of [node.start + 1, node.endTagStart && node.endTagStart + 2]) {
      if (!start) continue;
      result.push({
        range: tagRange(start),
        severity: Severity.Hint,
        tags: [DEPRECATED_TAG],
        code: DiagnosticCode.Deprecated,
        source: SOURCE,
        message: `Deprecated tag '${tag}'`,
      });
    }
  }

  const attributes = [...node.attributesMap].filter(([name]) => !name.startsWith(SUBSTITUTION_CHAR));
  const attributeResults = await Promise.all(
    attributes.map(([name, info]) => checkAttribute(ctx, template, vHtml, node, elementType, name, info)),
  );
  return [...result, ...attributeResults.flat()];
}

// 有绑定时 lit 会在 raw-text 元素末尾添加 marker 注释，SSR 内容中没有，节点索引对不上
const rawTextHints = new Map([
  ['script', ''],
  ['style', ', use `css` or theme instead'],
  ['textarea', ', use `.value` instead'],
  ['title', ', use `document.title` instead'],
]);

/** gem-ssr 不能 hydrate raw-text 元素中的绑定，整个模板会在客户端重新渲染 */
function checkRawText(template: Template, node: HtmlNode): Diagnostic[] {
  const tag = node.tag!;
  const hint = rawTextHints.get(tag);
  if (hint === undefined || !node.startTagEnd || !node.endTagStart) return [];
  if (!template.hasSubstitution(node.startTagEnd, node.endTagStart)) return [];
  return [
    {
      range: template.toRangeFromOffsets(node.start + 1, node.start + 1 + tag.length),
      severity: Severity.Warning,
      code: DiagnosticCode.SsrRestriction,
      source: SOURCE,
      message: `Bindings inside \`<${tag}>\` are not hydrated, the whole template is rendered again on the client${hint}`,
    },
  ];
}

export async function getHtmlDiagnostics(
  project: Project,
  file: SourceFile,
  templates: Template[],
  elements: Map<string, ElementRef>,
  config: GemConfiguration,
): Promise<Diagnostic[]> {
  const ctx = new DiagnosticContext(project, file, elements, config);
  const results = await Promise.all(
    templates.map((template) => {
      const vHtml = htmlLs.parseHTMLDocument(template.doc);
      const nodes: HtmlNode[] = [];
      forEachHtmlNode(vHtml.roots, (node) => node.tag && nodes.push(node));
      const rawTextResults =
        ctx.ssr && template.tagName !== 'raw' ? nodes.flatMap((node) => checkRawText(template, node)) : [];
      return Promise.all([...nodes.map((node) => checkNode(ctx, template, vHtml, node)), rawTextResults]);
    }),
  );
  return results.flat(2);
}

function nodeRange(file: SourceFile, node: Node) {
  return { start: toPosition(file.text, node.getStart(file)), end: toPosition(file.text, node.end) };
}

/** 元素定义类的建议，严格模式下变成警告 */
export function getElementClassDiagnostics(file: SourceFile, strict: boolean): Diagnostic[] {
  const suggestion = strict ? Severity.Warning : Severity.Hint;
  const result: Diagnostic[] = [];
  for (const node of file.statements) {
    if (!ts.ast.isClassDeclaration(node) || !getTagFromDecorator(node)) continue;

    if (node.name && !node.name.text.endsWith('Element')) {
      result.push({
        range: nodeRange(file, node.name),
        severity: suggestion,
        code: DiagnosticCode.SuggestionClassName,
        source: SOURCE,
        message: 'Element definition class suggests the suffix to use `Element`',
      });
    }

    const isShadowDom = getDecoratorNames(node).includes('shadow');
    for (const member of node.members) {
      const nameNode = 'name' in member ? (member.name as Node | undefined) : undefined;
      const name = nameNode && ts.ast.isIdentifier(nameNode) ? nameNode.text : '';
      if (strict && name.length > 3 && name === name.toLowerCase() && name.startsWith('on')) {
        result.push({
          range: nodeRange(file, member),
          severity: Severity.Warning,
          code: DiagnosticCode.SuggestionPropName,
          source: SOURCE,
          message: 'Consider changing the name, it looks too much like the html event handler',
        });
      }

      if (!ts.ast.isPropertyDeclaration(member) || !member.modifiers) continue;
      const decorators = getDecoratorNames(member);

      if (
        decorators.includes('property') &&
        member.postfixToken?.kind !== ts.ast.SyntaxKind.QuestionToken &&
        !member.initializer
      ) {
        result.push({
          range: nodeRange(file, member),
          severity: suggestion,
          code: DiagnosticCode.SuggestionPropOptional,
          source: SOURCE,
          message: 'Custom element property should be optional',
        });
      }

      if (!decorators.includes('slot') && !decorators.includes('part')) continue;
      const missStaticKeyword = member.modifiers.every((e) => e.kind !== ts.ast.SyntaxKind.StaticKeyword);
      if (missStaticKeyword || !isShadowDom) {
        result.push({
          range: nodeRange(file, member),
          severity: Severity.Warning,
          code: DiagnosticCode.DecoratorSyntaxError,
          source: SOURCE,
          message: missStaticKeyword
            ? 'Use static field for `@part` and `@slot`'
            : 'Not available on light dom `@part` and `@slot`',
        });
      }
    }
  }
  return result;
}

/**
 * 装饰器会使用被装饰的成员和元素类，过滤掉 TypeScript 的未使用提示
 */
export function isUnusedDecoratedDiagnostic(file: SourceFile, diagnostic: Diagnostic) {
  const isUnused =
    diagnostic.severity === Severity.Hint &&
    (diagnostic.tags?.includes(UNNECESSARY_TAG) || UNUSED_CODES.has(Number(diagnostic.code)));
  if (!isUnused) return false;

  const declaration = ts.ast.getTokenAtPosition(file, toOffset(file.text, diagnostic.range.start)).parent;
  if (!declaration) return false;
  if (ts.ast.isClassDeclaration(declaration)) return !!getTagFromDecorator(declaration);
  if (ts.ast.isMethodDeclaration(declaration) || ts.ast.isPropertyDeclaration(declaration)) {
    return !!declaration.modifiers?.some(ts.ast.isDecorator);
  }
  return false;
}

/** 属性名格式错误的快速修复 */
export function getAttrFormatFixes(uri: string, diagnostics: readonly Diagnostic[]): CodeAction[] {
  return diagnostics
    .filter((d) => d.source === SOURCE && d.code === DiagnosticCode.AttrFormatError && d.data)
    .map((diagnostic) => {
      const { replacement } = diagnostic.data as AttrFormatData;
      return {
        title: `Convert attribute to '${replacement}'`,
        kind: 'quickfix',
        diagnostics: [diagnostic],
        isPreferred: true,
        edit: { changes: { [uri]: [{ range: diagnostic.range, newText: replacement }] } },
      };
    });
}
