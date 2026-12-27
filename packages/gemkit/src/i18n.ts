import { isServer } from '@mantou/gem/lib/server';

/**
 * The default language has no path prefix. Other languages use the `/<lang>` prefix. When `prefixDefault` is `true`, all languages include the prefix.
 * Paths without a prefix belong to the default language.
 */
export function splitLanguage(pathname: string, languages: string[], defaultLanguage: string, prefixDefault = false) {
  const lang = pathname.split('/')[1];
  if ((prefixDefault || lang !== defaultLanguage) && languages.includes(lang)) {
    return { lang, path: pathname.slice(lang.length + 1) || '/' };
  }
  return { lang: defaultLanguage, path: pathname };
}

export function localizePath(lang: string, path: string, defaultLanguage: string, prefixDefault = false) {
  if (lang === defaultLanguage && !prefixDefault) return path;
  return path === '/' ? `/${lang}` : `/${lang}${path}`;
}

/** User's last used language */
export const LANGUAGE_COOKIE = 'gemkit-lang';

/** Client-side applications without language prefixes inherit the website's language. */
export function getPreferredLanguage(languages: string[], fallback: string) {
  if (isServer) return fallback;
  const cookie = document.cookie.split(/;\s*/).find((part) => part.startsWith(`${LANGUAGE_COOKIE}=`));
  return matchLanguage([cookie?.split('=')[1], ...navigator.languages], languages) || fallback;
}

export function saveLanguage(lang: string) {
  if (isServer) return;
  // Default is `strict`. Server fails to read from other websites
  const expires = Date.now() + 365 * 24 * 3600 * 1000;
  return cookieStore.set({ name: LANGUAGE_COOKIE, value: lang, path: '/', expires, sameSite: 'lax' });
}

/** A list of languages in `Accept-Language`, sorted by weight, for example `zh-CN,zh;q=0.9,en;q=0.8` */
export function parseAcceptLanguage(header: string) {
  return header
    .split(',')
    .map((item) => {
      const [lang, q] = item.trim().split(';q=');
      return { lang, q: q === undefined ? 1 : Number(q) };
    })
    .filter(({ lang, q }) => lang && lang !== '*' && q > 0)
    .sort((a, b) => b.q - a.q)
    .map(({ lang }) => lang);
}

/**
 * Match user-preferred languages in sequence, first matching complete codes, then the primary language, e.g. `zh-CN` matches `zh-CN`, `zh`.
 * The scripts on the static redirect page follow the same rules.
 */
export function matchLanguage(preferred: (string | undefined)[], languages: string[]) {
  return preferred.flatMap((lang) => (lang ? [lang, lang.split('-')[0]] : [])).find((lang) => languages.includes(lang));
}
