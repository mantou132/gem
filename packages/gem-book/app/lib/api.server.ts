import fs from 'node:fs';
import path from 'node:path';

import { camelToKebabCase, kebabToCamelCase } from '@mantou/gem/lib/utils';
import { Analyzer, type ElementDetail, type ExportDetail } from 'gem-analyzer';

import { applyImportMap, PROJECT_DIR } from './common.server';

let analyzer: Analyzer | undefined;

// The parent class might be imported from a package, such as `@mantou/tap-ui/elements/button`, and use `importMap` to locate the source code.
function resolveModule(specifier: string) {
  const src = applyImportMap(specifier);
  if (src === specifier) return;
  const file = path.join(PROJECT_DIR, `${src}.ts`);
  return fs.existsSync(file) ? file : undefined;
}

// The `<gbp-api>` tags within the same file are processed only once. Re-analysis occurs upon file modification.
const cache = new Map<string, { mtime: number; result: ReturnType<Analyzer['analyze']> }>();

function analyze(file: string) {
  const { mtimeMs } = fs.statSync(file);
  const cached = cache.get(file);
  if (cached?.mtime === mtimeMs) return cached.result;
  analyzer ??= new Analyzer({ cwd: PROJECT_DIR, resolveModule });
  const result = analyzer.analyze(file);
  cache.set(file, { mtime: mtimeMs, result });
  return result;
}

const renderCode = (s = '', deprecated?: boolean, prefix?: string) => {
  if (!s) return '';
  const code = `\`${[prefix, s].filter(Boolean).join(' ').replace(/\|/g, '\\|').replace(/\n/g, ' ')}\``;
  return deprecated ? `~~${code}~~` : code;
};

const getAccessorPrefix = ({ getter, setter }: { getter?: boolean; setter?: boolean }) =>
  [getter && 'get', setter && 'set'].filter(Boolean).join('/');

const renderDescription = ({ description = '' }: { description?: string }) => description.replaceAll('\n', '<br>');

/** Hide the description column when no descriptions are available. */
function renderTable<T>(list: T[], headers: string[], fields: ((data: T) => string)[]) {
  const hasDescription = list.some((item) => (item as { description?: string }).description);
  const allHeaders = hasDescription ? [...headers, 'Description'] : headers;
  const allFields = hasDescription ? [...fields, renderDescription as (data: T) => string] : fields;
  return [
    `|${allHeaders.map((header) => ` ${header} |`).join('')}`,
    `|${allHeaders.map(() => ' --- |').join('')}`,
    ...list.map((item) => `|${allFields.map((field) => ` ${field(item)} |`).join('')}`),
    '',
  ].join('\n');
}

/** Convert element's API to Markdown; `headingLevel` is the starting heading level */
function renderElement(detail: ElementDetail, headingLevel: number, root = detail): string {
  const { constructorName, constructorExtendsName, constructorParams, extend } = detail;
  const { staticProperties, staticMethods, properties, methods, events, cssStates, parts, slots } = detail;

  // Use the class name as the heading and list inherited members below it.
  const renderHeader = (text: string) => {
    const level = '#'.repeat(headingLevel + (root.extend ? 1 : 0));
    const title = root.extend ? `\`${constructorName}\` ${text}` : text;
    // Align with the anchor points of the previous version.
    const hash = [constructorName, text]
      .map((e) => camelToKebabCase(kebabToCamelCase(e).replaceAll(' ', '')).replace('-', ''))
      .filter(Boolean)
      .join('-');
    return `${level} ${title} {#${hash}}\n\n`;
  };

  let text = '';
  if (root.extend)
    text += `${'#'.repeat(headingLevel)} ${constructorName} {#${camelToKebabCase(constructorName).replace('-', '')}}\n\n`;
  text += `${detail.description || ''}\n\n`;
  if (constructorExtendsName) {
    text += `${detail.shadow ? 'Shadow DOM; ' : ''}Extends ${renderCode(constructorExtendsName)}\n\n`;
  }
  if (constructorName && constructorParams.length) {
    text += renderHeader(`Constructor \`${constructorName}()\``);
    text += renderTable(
      constructorParams,
      ['Params', 'Type'],
      [({ name }) => renderCode(name), ({ type }) => renderCode(type)],
    );
  }
  if (staticProperties.length) {
    text += renderHeader('Static Properties');
    text += renderTable(
      staticProperties,
      ['Property', 'Type'],
      [
        ({ name, deprecated, ...rest }) => renderCode(name, deprecated, getAccessorPrefix(rest)),
        ({ type }) => renderCode(type),
      ],
    );
  }
  if (staticMethods.length) {
    text += renderHeader('Static Methods');
    text += renderTable(
      staticMethods,
      ['Method', 'Type'],
      [({ name, deprecated }) => renderCode(name, deprecated), ({ type }) => renderCode(type)],
    );
  }
  const instanceProperties = properties.filter(
    ({ slot, cssState, part, isRef }) => !slot && !cssState && !part && !isRef,
  );
  if (instanceProperties.length) {
    text += renderHeader('Instance Properties');
    text += renderTable(
      instanceProperties,
      ['Property(Attribute)', 'Reactive', 'Type'],
      [
        ({ name, attribute, deprecated, ...rest }) =>
          renderCode(name, deprecated, getAccessorPrefix(rest)) +
          (attribute ? `(${renderCode(attribute, deprecated)})` : ''),
        ({ reactive }) => (reactive ? 'Yes' : ''),
        ({ type }) => renderCode(type),
      ],
    );
  }
  const instanceMethods = methods.filter(({ event }) => !event);
  if (instanceMethods.length) {
    text += renderHeader('Instance Methods');
    text += renderTable(
      instanceMethods,
      ['Method', 'Type'],
      [({ name, deprecated }) => renderCode(name, deprecated), ({ type }) => renderCode(type)],
    );
  }
  const others = [
    { type: 'Event', value: events },
    { type: 'Slot', value: slots },
    { type: 'Part', value: parts },
    { type: 'CSS State', value: cssStates },
  ].filter(({ value }) => value.length);
  if (others.length) {
    text += renderHeader('Other');
    text += renderTable(
      others,
      ['Type', 'Value'],
      [({ type }) => type, ({ value }) => value.map((e) => renderCode(e)).join(', ')],
    );
  }
  if (extend) text += `${renderElement(extend, headingLevel, detail)}\n\n`;
  return text;
}

/** Functions and classes exported */
const renderExports = (exports: ExportDetail[]) =>
  renderTable(
    exports.filter(({ kindName }) => kindName === 'FunctionDeclaration' || kindName === 'ClassDeclaration'),
    ['Name'],
    [({ name, deprecated }) => renderCode(name, deprecated)],
  );

/**
 * Analyze the Gem element in the file and generate API documentation (Markdown). Generate documentation for only the specified element when `name` is provided.
 * Generate export functions and classes when no elements are present.
 */
export function renderApi(file: string, { name = '', headingLevel = 3 }) {
  const { elements, exports } = analyze(file);
  const list = name ? elements.filter((element) => element.name === name) : elements;
  if (!list.length) return renderExports(exports);
  return list.map((detail) => renderElement(detail, headingLevel)).join('\n\n');
}
