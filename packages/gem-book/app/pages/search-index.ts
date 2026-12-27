import { GemElement } from '@mantou/gem';
import { page } from '@mantou/gemkit';

/**
 * Local search index, output to `<lang>/search-index/__data.json`, usable during static hosting as well.
 * The page itself does not display content.
 */
@page({ title: 'Search Index', meta: { robots: 'noindex' } })
export default class SearchIndexPage extends GemElement {}
