import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { ElementDetail } from 'gem-analyzer';
import { Analyzer } from 'gem-analyzer';

const dev = process.env.MODE === 'dev';
const elements = process.env.ELEMENTS?.split(',');

export function getElementPathList(elementsDir: string) {
  const paths = readdirSync(elementsDir)
    .map((filename) => path.resolve(elementsDir, filename))
    .filter((elementFilePath, index) => {
      if (!statSync(elementFilePath).isFile()) return false;
      if (elements) {
        return elements?.some((ele) => elementFilePath.includes(ele));
      } else if (dev) {
        return index < 2;
      }
      return true;
    });
  if (dev) {
    console.log('Compile files:', paths);
  }
  return paths;
}

const getChain = (detail: ElementDetail) => {
  let root = detail;
  const result: ElementDetail[] = [root];
  while (root.extend) {
    root = root.extend;
    result.push(root);
  }
  return result;
};

type Property = ElementDetail['properties'][number];

// Only reactive fields, CSS states, and setters are exposed as component props. Other fields (e.g. `contentRect`) and getters are accessed through the instance.
function isProp({ setter, event, reactive, cssState }: Property) {
  return !event && (reactive || !!cssState || !!setter);
}

const mergeElementDetail = (detail: ElementDetail): ElementDetail => {
  const chain = getChain(detail);
  return {
    ...detail,
    // Subclasses may redeclare parent class fields (e.g., modifying default values), preserving the decorators from the subclass.
    properties: [
      ...chain
        .flatMap((e) => e.properties)
        .reverse()
        .reduce((map, e) => {
          const base = map.get(e.name);
          const { reactive, attribute, cssState } = base && !isProp(e) ? base : e;
          return map.set(e.name, { ...e, reactive, attribute, cssState });
        }, new Map<string, Property>())
        .values(),
    ],
    methods: [
      ...new Map(
        chain
          .flatMap((e) => e.methods)
          .reverse()
          .map((e) => [e.name, e]),
      ).values(),
    ],
    events: [...new Set(chain.flatMap((e) => e.events))],
  };
};

const elementCache: Record<string, ElementDetail[] | undefined> = {};
// The declaration file in the dependency does not have decorators. Parent classes are analyzed from the dependency's source code.
const analyzer = new Analyzer({
  resolveModule: (specifier) => {
    if (specifier.startsWith('.')) return;
    const match = specifier.match(/^((?:@[^/]+\/)?[^/]+)\/(.+)$/);
    const files = [`${specifier}.ts`, ...(match ? [`${match[1]}/src/${match[2]}.ts`] : [])];
    return files.map((file) => path.resolve('node_modules', file)).find((file) => existsSync(file));
  },
});

export function getFileElements(elementFilePath: string) {
  elementCache[elementFilePath] ||= analyzer
    .analyze(elementFilePath)
    .elements.map((detail) => mergeElementDetail(detail));
  return elementCache[elementFilePath];
}

export function getComponentName(tag: string) {
  return tag.replace(/(^|-)(\w)/g, (_, __, $1: string) => $1.toUpperCase());
}

export function getJsDocDescName(name: string, deprecated?: boolean) {
  return `${deprecated ? '/**@deprecated */\n' : ''}${name}`;
}

export function getRelativePath(elementFilePath: string, outDir: string) {
  const basename = path.basename(elementFilePath, path.extname(elementFilePath));
  // FIXME: Temporarily assume that the output directory for src/elements is elements.
  const relativePath = path.relative(path.resolve(outDir), path.dirname(elementFilePath)).replace('src/', '');
  return `${relativePath}/${basename}`;
}

export function getComponentInfo(detail: ElementDetail) {
  const props = detail.properties.filter(isProp);
  const getters = detail.properties
    .filter((prop) => !prop.event && (prop.getter || !isProp(prop)))
    .map(({ name }) => name);
  const methods = detail.methods.map(({ name }) => name);
  return {
    componentName: getComponentName(detail.name),
    // Non-Attribute cannot be rendered on SSR and requires component setup on the client side.
    properties: props.filter(({ attribute }) => !attribute).map(({ name }) => name),
    // Component event prop name to event name
    events: Object.fromEntries(
      detail.properties.filter(({ event }) => event).map(({ event }) => [getEventProp(event!), event!]),
    ),
    getters,
    methods,
    members: [...methods, ...getters],
  };
}

export function getEventProp(event: string) {
  return `on${getComponentName(event)}`;
}

export function getPropsType({ constructorName, properties }: ElementDetail) {
  const members = properties
    .filter(isProp)
    .map(({ name, deprecated }) => `${getJsDocDescName(`'${name}'`, deprecated)}?: ${constructorName}['${name}'];`);
  return `{\n${members.join('\n')}\n}`;
}

export function getEventsType({ constructorName, properties }: ElementDetail, getKey = (event: string) => event) {
  const members = properties
    .filter(({ event }) => event)
    .map(
      ({ name, event, deprecated }) =>
        `${getJsDocDescName(`'${getKey(event!)}'`, deprecated)}: (event: CustomEvent<Required<Parameters<${constructorName}['${name}']>>[0]>) => void;`,
    );
  return `{\n${members.join('\n')}\n}`;
}

export function getExposeType({ constructorName }: ElementDetail, members: string[]) {
  return `Pick<${constructorName}, ${members.map((name) => `'${name}'`).join(' | ') || 'never'}>`;
}

export function toJs(value: unknown) {
  return JSON.stringify(value).replaceAll('"', "'");
}

interface GenerateOptions {
  /** Shared runtime for all components, output to `_runtime.js` */
  runtime: string;
  /** The corresponding `.js` content for the element file */
  getJs: (details: ElementDetail[]) => string;
  /** Contents of the corresponding `.d.ts` file. */
  getDts: (details: ElementDetail[]) => string;
  /** Other files, such as `.svelte` components */
  getExtraFiles?: (details: ElementDetail[]) => Record<string, string>;
}

/**
 * Each element file generates a `.js` (importing elements and components) and a `.d.ts` (type declarations for components and elements).
 */
export async function generateComponents(
  elementsDir: string,
  outDir: string,
  ns: string,
  { runtime, getJs, getDts, getExtraFiles }: GenerateOptions,
) {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.resolve(outDir, '_runtime.js'), runtime);
  await Promise.all(
    getElementPathList(elementsDir).map(async (elementFilePath) => {
      const details = getFileElements(elementFilePath);
      const relativePath = getRelativePath(elementFilePath, outDir);
      const filename = [ns, path.basename(relativePath)].filter((e) => !!e).join('-');
      const exportElement = `export * from '${relativePath}';\n`;
      writeFileSync(path.resolve(outDir, `${filename}.js`), [exportElement, getJs(details)].join('\n'));
      writeFileSync(
        path.resolve(outDir, `${filename}.d.ts`),
        [
          `import type { ${details.map((e) => e.constructorName).join(', ')} } from '${relativePath}';`,
          exportElement,
          getDts(details),
        ].join('\n'),
      );
      Object.entries(getExtraFiles?.(details) || {}).forEach(([name, content]) => {
        writeFileSync(path.resolve(outDir, name), content);
      });
    }),
  );
}
