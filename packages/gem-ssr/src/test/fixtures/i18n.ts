import { html } from '@mantou/gem';
import { I18n } from '@mantou/gem/helper/i18n';

/** Loaded language packs, `module:language` */
export const loads: string[] = [];

/** Function to record the loading of language pack */
export const loader =
  <T>(name: string, lang: string, pack: T) =>
  async () => {
    loads.push(`${name}:${lang}`);
    return { default: pack };
  };

// Some entries are missing. Explicitly specify types
export const i18n = new I18n<{ hello: string; onlyEn: string }>({
  cache: true,
  fallbackLanguage: 'en',
  resources: {
    en: loader('main', 'en', { hello: 'Hello', onlyEn: 'Only en' }),
    zh: loader('main', 'zh', { hello: '你好' }),
  },
});

export const sub = i18n.createSubModule('sub', {
  en: loader('sub', 'en', { title: 'Sub', onlyEn: 'Only en' }),
  zh: loader('sub', 'zh', { title: '子模块' }),
});

// Omit language packs for modules unused during rendering.
export const unused = i18n.createSubModule('unused', {
  en: { text: 'Unused' },
  zh: { text: '没有使用' },
});

export const page = async (lang: string, withSub: boolean) => {
  await i18n.setLanguage(lang);
  return html`<p>${i18n.get('hello')} ${i18n.get('onlyEn')}</p>${withSub ? html`<b>${sub.get('title')}</b>` : ''}`;
};

/** Submodules created at render time, e.g., page modules just loaded, are rendered after waiting for `ready`. */
export const lateSubModule = async (lang: string) => {
  await i18n.setLanguage(lang);
  const late = i18n.createSubModule('late', {
    en: loader('late', 'en', { title: 'Late' }),
    zh: loader('late', 'zh', { title: '后创建' }),
  });
  await i18n.ready;
  return html`<b>${late.get('title')}</b>`;
};
