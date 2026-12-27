import { createState, customElement, GemElement, html, template } from '@mantou/gem';

import { lazy, server, stream } from '../../decorators';

@customElement('gem-stream-lazy')
@lazy()
@stream()
export class GemStreamLazyElement extends GemElement {
  #state = createState({ ready: false, clicks: 0 });

  @server()
  #load = async () => {
    const delay = new URLSearchParams(location.search).has('demo') ? 400 : 100;
    await new Promise((resolve) => setTimeout(resolve, delay));
    this.#state({ ready: true });
  };

  @template()
  #content = () => {
    if (!this.#state.ready) {
      if (new URLSearchParams(location.search).has('empty')) return;
      return html`<article aria-busy="true"><i></i><i></i></article>`;
    }
    return html`
      <article>
        <strong elementtiming="fast">02　@lazy</strong>
        <button @click=${() => this.#state({ clicks: this.#state.clicks + 1 })}>
          ${this.#state.clicks ? `已水合 · ${this.#state.clicks}` : '点击水合'}
        </button>
      </article>
    `;
  };
}
