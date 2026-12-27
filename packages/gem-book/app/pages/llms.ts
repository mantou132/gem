import { GemElement } from '@mantou/gem';
import { page } from '@mantou/gemkit';

/**
 * Files for LLM are constructed and then output by CLI from the page's data file `<lang>/llms/__data.json`
 * `llms.txt`, `llms-full.txt`, and each page's `.md` file. The page itself does not display content
 */
@page({ title: 'LLMs', meta: { robots: 'noindex' } })
export default class LlmsPage extends GemElement {}
