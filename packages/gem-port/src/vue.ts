import { generateComponents, getComponentInfo, getEventsType, getExposeType, getPropsType, toJs } from './common';

/**
 * Vue 3 automatically sets properties based on `in`, and hydration also sets custom element properties. Thus, both attributes and events are directly passed through.
 */
const runtime = `import { defineComponent, h, ref } from 'vue';

export function createComponent(name, tag, { members }) {
  return defineComponent({
    name,
    inheritAttrs: false,
    setup(_, { attrs, slots, expose }) {
      const element = ref();
      expose(
        Object.defineProperties(
          {},
          Object.fromEntries(
            members.map((key) => [
              key,
              {
                get: () => {
                  const value = element.value[key];
                  return typeof value === 'function' ? value.bind(element.value) : value;
                },
              },
            ]),
          ),
        ),
      );
      return () => h(tag, { ...attrs, ref: element }, slots.default?.());
    },
  });
}
`;

/**
 * Type declaration reference:
 * https://vuejs.org/guide/extras/web-components.html#non-vue-web-components-and-typescript
 */
export async function generateVue(elementsDir: string, outDir: string, ns: string) {
  await generateComponents(elementsDir, outDir, ns, {
    runtime,
    getJs: (details) => `import { createComponent } from './_runtime.js';

${details
  .map((detail) => {
    const { componentName, members } = getComponentInfo(detail);
    return `export const ${componentName} = createComponent('${componentName}', '${detail.name}', ${toJs({ members })});`;
  })
  .join('\n')}
`,
    getDts: (details) => {
      const elements = details.map((detail) => {
        const { name: tag, constructorName } = detail;
        const { componentName, members, events } = getComponentInfo(detail);
        // Avoid conflicts with native events in `HTMLAttributes` (e.g. `onChange`).
        const omitKeys = [`keyof ${componentName}Props`, ...Object.keys(events).map((key) => `'${key}'`)].join(' | ');
        const typeProps = `
          /** @deprecated only for template type checking */
          $props: Omit<HTMLAttributes, ${omitKeys}> & ${componentName}Props & PublicProps;
          /** @deprecated only for template type checking */
          $emit: EmitFn<${componentName}Events>;`;
        return {
          tag,
          type: `
export type ${componentName}Props = ${getPropsType(detail)};
export type ${componentName}Events = ${getEventsType(detail)};
export type ${componentName}Expose = ${getExposeType(detail, members)};
export declare const ${componentName}: new () => ${componentName}Expose & {
  ${typeProps}
  /** @deprecated only for template type checking */
  $slots: { default?: () => any };
};
type ${componentName}Element = new () => ${constructorName} & {
  ${typeProps}
};`,
          componentName,
        };
      });
      return `import type { EmitFn, HTMLAttributes, PublicProps } from 'vue';
${elements.map(({ type }) => type).join('\n')}

declare module 'vue' {
  interface GlobalComponents {
    ${elements.map(({ tag, componentName }) => `'${tag}': ${componentName}Element;`).join('\n')}
  }
}
`;
    },
  });
}
