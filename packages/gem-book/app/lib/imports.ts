/**
 * The `<gbp-import>` module for local files is bundled with the website, using the website's Gem and the dependencies installed in the project.
 * `key` is a path relative to the project directory, registered by the CLI-generated `app.ts`.
 */
export const localImports = new Map<string, () => Promise<unknown>>();
