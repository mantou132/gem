export interface TitleOptions {
  /** Website title. Use this when the page has no title */
  title?: string;
  /** Page title template, `%s` will be replaced with the page title */
  titleTemplate?: string;
}

export function formatTitle(title: string | undefined, { title: siteTitle = '', titleTemplate = '%s' }: TitleOptions) {
  return title ? titleTemplate.replace('%s', title) : siteTitle;
}
