import { i18n } from '$gemkit/i18n';

const TRANSLATE_URL = 'https://translate.709922234.workers.dev';

// Translate only once per document. During development, translation is not performed on every request.
const cache = new Map<string, Promise<string>>();

/** Documents without content after removing top-level headings are documents that have not been translated. */
export const isUntranslated = (body: string) => !body.replace(/^\s*#\s.*$/m, '').trim();

/** Insert a prompt after the first-level heading */
const addNotice = (md: string, notice: string) => md.replace(/^(\s*#\s.*)$/m, `$1\n\n> [!WARNING]\n> ${notice}\n`);

/**
 * Document for the default language of machine translation. When failed, show the original text and the untranslated prompt.
 */
export function translate(md: string, sourceLang: string, targetLang: string) {
  const key = `${sourceLang}:${targetLang}:${md}`;
  let result = cache.get(key);
  if (!result) {
    result = fetch(TRANSLATE_URL, {
      method: 'POST',
      body: JSON.stringify({ text: md, sourceLang, targetLang }),
      signal: AbortSignal.timeout(60_000),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(res.statusText);
        const { content } = (await res.json()) as { content: string };
        return addNotice(content, i18n.get('machineTranslated'));
      })
      .catch(() => {
        // Retry on failure next time
        cache.delete(key);
        return addNotice(md, i18n.get('untranslated'));
      });
    cache.set(key, result);
  }
  return result;
}
