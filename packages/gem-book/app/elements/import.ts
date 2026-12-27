import { adoptedStyle, attribute, css, customElement, GemElement, mounted, state } from '@mantou/gem';

import { localImports } from '../lib/imports';

const style = css`
  :scope:not(:state(finished)) {
    display: inline-block;
    width: attr(width px);
    height: attr(height px);
  }
`;

/** The URL module dependencies are loaded from esm.sh, for example `canvas-confetti, lodash@4` */
const getImportMap = (dependencies: string) =>
  Object.fromEntries(
    ['@mantou/gem', ...dependencies.split(',')]
      .map((dep) => dep.trim())
      .filter(Boolean)
      .map((dep) => {
        const [name, version = 'latest'] = dep.split(/(.+)@/).filter(Boolean);
        return [name, `https://esm.sh/${name}@${version}`];
      }),
  );

/**
 * Load modules on the client. Bundle local files with the site and compile remote `.ts` files using esm.sh.
 * Insert the `name` element after the module loads.
 */
@customElement('gbp-import')
@adoptedStyle(style)
export class GbpImportElement extends GemElement {
  @attribute src: string;
  @attribute name: string;
  @attribute dependencies: string;
  @state finished: boolean;

  @mounted()
  #load = async () => {
    try {
      const load = localImports.get(this.src);
      if (load) {
        await load();
        return;
      }
      if (/\.m?js$/.test(new URL(this.src, location.href).pathname)) {
        await import(/* webpackIgnore: true */ this.src);
        return;
      }
      const res = await fetch(this.src);
      if (!res.ok) throw new Error(res.statusText || 'Not Found');
      const body = JSON.stringify({
        lang: 'ts',
        code: await res.text(),
        target: 'es2022',
        importMap: { imports: getImportMap(this.dependencies) },
      });
      const { code } = await (await fetch('https://esm.sh/transform', { method: 'POST', body })).json();
      const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      await import(/* webpackIgnore: true */ url);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
    } finally {
      this.finished = true;
      if (this.name) this.after(document.createElement(this.name));
    }
  };
}
