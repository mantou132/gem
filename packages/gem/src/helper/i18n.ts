import type { RouteTrigger } from '../elements/base/route';
import type { UpdateHistoryParams } from '../lib/history';
import type { TemplateResult } from '../lib/lit-html';
import { html, UpdateToken } from '../lib/reactive';
import { isolate, isServer, ssrHooks } from '../lib/server';
import { createStore, type Store } from '../lib/store';
import { addMicrotask, GemError } from '../lib/utils';
import { logger } from './logger';

// Hello, $1
// See $1<detail>
// Use &dollar; &lt; &gt. Instead of $ < > when using in nested templates.
const splitReg = /\$\d(?:<[^>]*>)?/;
const matchReg = /\$(\d)(<([^>]*)>)?/g;
const matchStrIndex = 3;

export function splice(rawValue: string, ...rest: (((s: string) => TemplateResult) | string)[]) {
  const templateArr = rawValue.split(splitReg) as unknown as TemplateStringsArray;
  const values: (TemplateResult | string)[] = [];
  let result: RegExpExecArray | null;
  while ((result = matchReg.exec(rawValue))) {
    const str = result[matchStrIndex];
    const index = Number(result[1]) - 1;
    const arg = rest[index];
    values.push(typeof arg === 'function' ? arg(str) : arg);
  }
  return html(templateArr, ...values);
}

// Use the main module's translation update notifications during submodule construction.
let parentStore: Store<object> | undefined;

// A language change updates every element. Batch notifications from multiple modules into a single microtask.
const updateElements = () => {
  const temp: Element[] = [document.documentElement];
  while (temp.length) {
    const element = temp.pop()!;
    (element as any)[UpdateToken]?.();
    // Use depth-first traversal as with the gem update mechanism.
    temp.push(...[...element.children, ...(element.shadowRoot?.children || [])].reverse());
  }
};

type Msg =
  | {
      message: string;
      description: string;
    }
  | string;

type I18nJSON<T> = {
  currentLanguage: string;
  currentLanguagePack: Partial<T>;
};

/**
 * Locale loading function, e.g. `() => import('./zh.json')`, where each language is bundled into a separate file and only the required languages are loaded.
 *
 * Types are inferred only from `default`. Otherwise, the module object itself would be inferred as a language pack.
 */
type PackLoader<T> = () => Promise<{ default: Partial<T> } | NoInfer<Partial<T>>>;

interface Resources<T> {
  [key: string]: Partial<T> | PackLoader<T>;
}

interface I18nOptions<T> {
  resources: Resources<T>;
  fallbackLanguage: string;
  // Can be specified in the constructor, but will be overridden by the language parameter in the URL.
  currentLanguage?: string;
  /**
   * Caches the user's selected language; `true` indicates automatic caching when language is changed, `manual` requires a call to `setCache` to cache.
   *
   * Use cached language packs while the loader runs, then refresh the cache.
   */
  cache?: boolean | 'manual';
  // Cache and SSR output key. Library must set this to avoid conflict with app-level i18n.
  cachePrefix?: string;
  // When `path` is used, the page route cannot be identical to the language code.
  urlParamsType?: 'path' | 'querystring' | 'ccTLD' | 'gTLD';
  urlParamsName?: string;
  onChange?: (currentLanguage: string) => void;
}

/** Submodule follows the main module's language switch and can only read. */
export type I18nSubModule<T> = Pick<I18n<T>, 'get' | 'ready' | 'currentLanguage' | 'resources'>;

export class I18n<T = Record<string, Msg>> implements RouteTrigger {
  resources: I18nOptions<T>['resources'];
  fallbackLanguage: I18nOptions<T>['fallbackLanguage'];
  cache?: I18nOptions<T>['cache'];
  cachePrefix = 'gem-i18n';
  urlParamsType?: I18nOptions<T>['urlParamsType'];
  urlParamsName?: I18nOptions<T>['urlParamsName'];
  onChange?: I18nOptions<T>['onChange'];

  // During SSR, each request uses a distinct language; `pending` refers to the language currently being switched to.
  #state = isolate({ currentLanguage: '', pending: undefined as Promise<string> | undefined });

  // Submodule follows the main module's language switch without modifying document language, no language caching, only caches language packs.
  #isSub = !!parentStore;
  readonly store: Store<object> = parentStore ?? createStore({});
  #subModules = new Set<I18n<any>>();

  get currentLanguage() {
    return this.#state.currentLanguage;
  }

  /** Wait for all language packs and submodules before rendering newly loaded modules. */
  get ready(): Promise<unknown> {
    // During concurrent SSR, the route module might be imported for the first time in one request, but the submodule is not yet available when the current request switches language.
    const subs = [...this.#subModules].map((sub) =>
      isServer && !sub.#state.pending ? sub.setLanguage(this.currentLanguage) : sub.ready,
    );
    return Promise.all([this.#state.pending, this.#fallbackLoading, ...subs]);
  }

  // Compatible with `<gem-route>`
  replace = ({ path }: UpdateHistoryParams) => this.setLanguage(path!);
  getParams = () => ({ path: this.currentLanguage });

  get #cacheKey() {
    return `${this.cachePrefix}:current`;
  }

  get #storeKey() {
    return `i18n:${this.cachePrefix}`;
  }

  get #urlParamsLang() {
    const { hostname, pathname, search } = location;
    const parts = hostname.split('.');
    switch (this.urlParamsType) {
      case 'ccTLD':
        return parts.pop();
      case 'gTLD':
        return parts.shift();
      case 'path':
        return pathname.split('/')[1];
      default: {
        const fragment = (this.urlParamsName && new URLSearchParams(search).get(this.urlParamsName)) || '';
        return fragment in this.resources ? fragment : '';
      }
    }
  }

  get #cacheLang() {
    return (!this.#isSub && this.cache && localStorage.getItem(this.#cacheKey)) || '';
  }

  set #lang(lang: string) {
    if (!this.#isSub) document.documentElement.lang = lang;
    this.#state.currentLanguage = lang;
    this.onChange?.(lang);
  }

  /**
   * Record modules used during SSR into the store, read them at render completion, and output the language pack for the current language.
   * Restore on client construction. No need to reload.
   */
  #ssrData = Object.defineProperties(
    {},
    {
      currentLanguage: { enumerable: true, get: () => this.currentLanguage },
      currentLanguagePack: { enumerable: true, get: () => this.#getCompletePack() },
    },
  );

  #inConstructor = true;
  constructor(options: I18nOptions<T>) {
    if (!options.resources[options.fallbackLanguage]) {
      throw new GemError('i18n: fallbackLanguage invalid');
    }

    const { currentLanguage, ...rest } = options;
    Object.assign<I18n<T>, Omit<I18nOptions<T>, 'currentLanguage'>>(this, rest);

    const ssrData = isServer ? undefined : (ssrHooks.createStore?.(this.#storeKey) as I18nJSON<T> | undefined);
    // Messages already included in the fallback language
    if (ssrData) this.resources[ssrData.currentLanguage] = ssrData.currentLanguagePack;

    // Submodule uses the language of the main module currently, which may differ from the server-side output, for example if the client has switched language.
    const lang = this.#isSub
      ? currentLanguage || ssrData?.currentLanguage
      : ssrData?.currentLanguage || this.#urlParamsLang || currentLanguage || this.#cacheLang;

    if (lang) {
      this.#lang = lang;
      // Hydration provides a complete language pack. The initial locale may differ from the saved preference.
      if (lang !== ssrData?.currentLanguage) this.setLanguage(lang);
    } else {
      this.resetLanguage();
    }
    this.#inConstructor = false;
  }

  #getPack(lang: string): Record<string, Msg> | undefined {
    const data = this.resources[lang];
    return data && typeof data === 'object' ? (data as any) : undefined;
  }

  /** Current language pack containing fallback messages. After server-side output, clients no longer need to load fallback language. */
  #getCompletePack() {
    const pack: Record<string, Msg> = { ...this.#getPack(this.fallbackLanguage) };
    for (const [key, msg] of Object.entries(this.#getPack(this.currentLanguage) || {})) {
      if (msg) pack[key] = msg;
    }
    return pack as Partial<T>;
  }

  get(s: keyof T): string;
  get(s: keyof T, ...rest: (((str: string) => TemplateResult) | string)[]): TemplateResult;
  get(s: keyof T, ...rest: (((str: string) => TemplateResult) | string)[]) {
    if (isServer) ssrHooks.updateStore?.(this.#storeKey, this.#ssrData);
    const key = s as string;
    const currentPack = this.#getPack(this.currentLanguage);
    const fallbackPack = this.#getPack(this.fallbackLanguage);
    const msg = currentPack?.[key] || fallbackPack?.[key];
    // The client loads only the current language. The fallback language is loaded only when a message is missing.
    if (!msg && currentPack && !fallbackPack) this.#loadFallback();
    const rawValue: string = (typeof msg === 'object' ? msg.message : msg) || `[${key}]`;
    if (!rest.length) return rawValue;
    return splice(rawValue, ...rest);
  }

  detectLanguage() {
    const availableLangs = Object.keys(this.resources);
    const uiLangs = navigator.languages.map((lang) => lang.replace(/-(.*)/, ($1) => $1.toUpperCase()));
    for (const lang of uiLangs) {
      const matched = availableLangs.find((e) => e === lang || lang.startsWith(`${e}-`));
      if (matched) return matched;
    }
    return this.fallbackLanguage;
  }

  #packCacheKey(lang: string) {
    return `${this.cachePrefix}:pack:${lang}`;
  }

  #readPackCache(lang: string): Partial<T> | undefined {
    if (!this.cache || isServer) return;
    try {
      return JSON.parse(localStorage.getItem(this.#packCacheKey(lang)) || 'null') || undefined;
    } catch {
      //
    }
  }

  /** Cache only the active language pack and return true if its contents changed. */
  #writePackCache(lang: string, pack: Partial<T>) {
    if (!this.cache || isServer) return false;
    const key = this.#packCacheKey(lang);
    const json = JSON.stringify(pack);
    try {
      if (localStorage.getItem(key) === json) return false;
      const keep = new Set([lang, this.currentLanguage, this.fallbackLanguage].map((e) => this.#packCacheKey(e)));
      const prefix = this.#packCacheKey('');
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith(prefix) && !keep.has(k)) localStorage.removeItem(k);
      }
      localStorage.setItem(key, json);
    } catch {
      // For example, exceeding storage limits
    }
    return true;
  }

  /** Return synchronously upon loading to avoid asynchronous updates in the constructor. Use cache if available, otherwise update after loading is complete. */
  #loadPack(lang: string): Partial<T> | Promise<Partial<T>> {
    const data = this.resources[lang];
    if (typeof data !== 'function') return data;
    const cached = this.#readPackCache(lang);
    const loading = data().then((mod: any) => {
      const pack = (mod && typeof mod.default === 'object' ? mod.default : mod) as Partial<T>;
      this.resources[lang] = pack;
      if (this.#writePackCache(lang, pack) && cached) this.#notify();
      return pack;
    });
    if (!cached) return loading;
    // Continue using cache upon load failure
    loading.catch((err) => logger.warn(`${this.cachePrefix}: failed to load \`${lang}\``, err));
    this.resources[lang] = cached;
    return cached;
  }

  #notify(changed = false) {
    this.store();
    if (changed) this.scheduleLanguageUpdate(updateElements);
    else addMicrotask(updateElements);
  }

  #fallbackLoading?: Promise<unknown>;
  #loadFallback() {
    this.#fallbackLoading ||= Promise.resolve(this.#loadPack(this.fallbackLanguage)).then(() => this.#notify());
  }

  /** The routing framework can update elements upon submission of page data in a new language. */
  protected scheduleLanguageUpdate(update: () => void) {
    addMicrotask(update);
  }

  /** Load language packs for the main and submodules. Return synchronously once all are loaded. */
  #load(modules: I18n<any>[], lang: string) {
    const packs = modules.flatMap((i18n) => {
      // Server-side rendering requires synchronous reading of messages from fallback languages, and the output message bundle includes messages from fallback languages.
      const langs = isServer && lang !== i18n.fallbackLanguage ? [lang, i18n.fallbackLanguage] : [lang];
      return langs.map((e) => i18n.#loadPack(e));
    });
    if (packs.some((e) => e instanceof Promise)) return Promise.all(packs);
  }

  /** Load the main module and sub-module language packs first, then switch simultaneously to avoid language mixing in the page. */
  setLanguage(lang: string): Promise<string> {
    if (!this.resources[lang]) {
      logger.warn(`${this.cachePrefix}: not found \`${lang}\``);
      return this.resetLanguage();
    }
    const modules = [this, ...this.#subModules];
    const commit = () => {
      const changed = lang !== this.currentLanguage;
      // When a new switch is submitted during loading, let the new switch take effect to prevent slow language packs from overriding the language selected after the fact.
      for (const i18n of modules) {
        if (i18n.#state.pending === promise && lang !== i18n.currentLanguage) i18n.#lang = lang;
      }
      if (!this.#inConstructor && this.#state.pending === promise && (changed || loading)) this.#notify(changed);
      if (this.cache === true && this.#state.pending === promise) this.setCache();
      return lang;
    };
    const loading = this.#load(modules, lang);
    const promise = loading ? loading.then(commit) : Promise.resolve(lang);
    for (const i18n of modules) i18n.#state.pending = promise;
    if (!loading) commit();
    return promise;
  }

  resetLanguage() {
    if (this.cache) localStorage.removeItem(this.#cacheKey);
    return this.setLanguage(this.detectLanguage());
  }

  // Typically used in `onChange`. Child module's language is inherited from parent module and not cached.
  setCache() {
    if (this.#isSub) return;
    localStorage.setItem(this.#cacheKey, this.currentLanguage);
  }

  /**
   * Submodules follow the parent language and allow translation bundles to be split by route.
   *
   * @example
   *
   * const pageI18n = i18n.createSubModule('page', {
   *   en: () => import('./en.json'),
   *   zh: () => import('./zh.json'),
   * });
   */
  createSubModule<K = Record<string, Msg>>(name: string, resources: Resources<K>): I18nSubModule<K> {
    parentStore = this.store;
    try {
      const module = new I18n<K>({
        resources,
        cachePrefix: `${this.cachePrefix}-${name}`,
        currentLanguage: this.currentLanguage,
        fallbackLanguage: this.fallbackLanguage,
        cache: this.cache,
      });
      this.#subModules.add(module);
      return module;
    } finally {
      parentStore = undefined;
    }
  }
}
