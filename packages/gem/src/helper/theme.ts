import type { GemElement, Sheet } from '../lib/reactive';
import { css, SheetToken } from '../lib/reactive';
import { getRequestValue, isServer } from '../lib/server';
import type { Store } from '../lib/store';
import { connect, createStore } from '../lib/store';
import type { Updater } from '../lib/utils';
import { camelToKebabCase, createUpdater, randomStr } from '../lib/utils';

export type Theme<T> = Updater<T> &
  Sheet<unknown> & {
    [K in keyof T as K extends `${string}Color`
      ? `${string & K}${'' | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900}`
      : K]: string;
  };

const themeStoreMap = new WeakMap();
const themePropsMap = new WeakMap();

/**Get the original value of the theme */
export function getThemeStore<T>(theme: Theme<T>) {
  return themeStoreMap.get(theme) as Store<T>;
}

/**Get CSS variable name */
export function getThemeProps<T>(theme: Theme<T>) {
  return themePropsMap.get(theme) as Theme<T>;
}

function createThemeFromProps<T extends Record<string, unknown>>(
  themeObj: T,
  props: Record<string, string> = {},
  salt = randomStr(),
) {
  const styleSheet = css({})[SheetToken];
  const store = createStore<T>(themeObj);
  // Synchronize variable name assignment. Newly added keys are readable immediately after update. Style content is updated asynchronously from store.
  const defineProps = () => {
    Object.keys(store).forEach((key) => {
      if (!props[key]) {
        props[key] = `--${camelToKebabCase(key)}-${salt}`;
        theme[key] = `var(${props[key]})`;
      }
    });
  };
  const theme: any = new Proxy(
    createUpdater({ [SheetToken]: styleSheet }, (payload: Partial<T>) => {
      store(payload);
      defineProps();
    }),
    {
      get(target: any, key: string | symbol) {
        // SSR's theme values and stylesheet must be isolated by request.
        if (isServer && key === SheetToken)
          return getRequestValue(styleSheet, () => updateContent(css({})[SheetToken]));
        if (typeof key === 'string' && !target[key]) {
          const [_, origin, weight] = key.match(/^(\w*Color)(\d+)$/) || [];
          if (origin) target[key] = `oklch(from ${target[origin]} calc(l - ${(Number(weight) - 400) / 1000}) c h)`;
        }
        return target[key];
      },
    },
  );
  themePropsMap.set(theme, props);
  themeStoreMap.set(theme, store);

  const updateContent = (sheet: typeof styleSheet) => {
    defineProps();
    let rules = '';
    Object.keys(store).forEach((key) => {
      rules += `${props[key]}:${store[key]};`;
    });
    sheet.setContent(`&,:host{${rules}}`);
    return sheet;
  };
  updateContent(styleSheet);
  connect(store, () => updateContent(theme[SheetToken]).updateStyle());
  return theme as Theme<T>;
}

/**
 * For `@adoptedStyle(theme)`, similar to `css`
 *
 * `key` is used as a suffix for CSS variable names, ensuring consistent variable names between server and client in SSR scenarios.
 * The `ssr` option in `swc-plugin-gem` will automatically append the top-level theme to the module.
 */
export function createScopedTheme<T extends Record<string, unknown>>(themeObj: T, key?: string) {
  return createThemeFromProps(themeObj, {}, key);
}

/** Global theme, `key` is the same as `createScopedTheme` */
export function createTheme<T extends Record<string, unknown>>(themeObj: T, key?: string) {
  const result = createScopedTheme(themeObj, key);
  document.adoptedStyleSheets.push(result[SheetToken].getStyle());
  return result;
}

/** Used to override the global theme */
export function createOverrideTheme<T extends Record<string, unknown>>(theme: Theme<T>, themeObj: Partial<T>) {
  return createThemeFromProps(themeObj, getThemeProps(theme));
}

/**
 * Returns a theme object that is also a decorator function used to decorate a theme update function.
 * All instances share variable names; `key` is the same as `createScopedTheme`.
 *
 * @example
 * ```ts
 * const elementTheme = createDecoratorTheme({ color: '' });
 * class MyElement {
 *   @​elementTheme()
 *   #theme = () => ({ color: this.color });
 * }
 * ```
 * */
export function createDecoratorTheme<T extends Record<string, unknown>>(themeObj: T, key?: string) {
  const themeAsKeys = createThemeFromProps(themeObj, {}, key);
  const props = getThemeProps(themeAsKeys);
  const update = <E extends GemElement, V extends () => T, K = any[] | undefined>(
    getDep?: K extends readonly any[] ? (instance: E) => K : undefined,
  ) => {
    type Ctx = ClassFieldDecoratorContext<E, V> | ClassMethodDecoratorContext<E, V>;
    return (_: any, { addInitializer, access }: Ctx) => {
      addInitializer(function (this: E) {
        const theme = createThemeFromProps({ ...themeObj }, props, key);
        const style = theme[SheetToken].getStyle(this, true);
        this.internals.sheets.push(style);
        this.memo(
          () => {
            const next = access.get(this).apply(this);
            // https://bugs.webkit.org/show_bug.cgi?id=326327
            // SSR requires an update to the stylesheet text
            if (isServer || CSS.supports(`font:-apple-system-body`)) return theme(next);
            const rule = this.shadowRoot
              ? style.cssRules[0]
              : (style.element.sheet?.cssRules[0] as CSSScopeRule | undefined)?.cssRules[0];
            // During initial Light DOM rendering, the <style> element has not been inserted yet, so the sheet is empty.
            if (!(rule instanceof CSSStyleRule)) return theme(next);
            for (const key in props) {
              rule.style.setProperty(props[key], next[key]);
            }
          },
          getDep && (() => getDep(this) as any),
        );
      });
    };
  };
  // I don't know why `as` can resolve the issue of external `SheetToken` not being nameable.
  return createUpdater(themeAsKeys, update) as Updater<Theme<T>, typeof update>;
}
