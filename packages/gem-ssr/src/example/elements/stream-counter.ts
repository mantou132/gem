import { createState, customElement, GemElement, html, shadow, template } from '@mantou/gem';

@customElement('gem-stream-counter')
@shadow()
export class GemStreamCounterElement extends GemElement {
  #state = createState({ count: 0 });

  @template()
  #content = () => html`
    <button @click=${() => this.#state({ count: this.#state.count + 1 })}>Clicks: ${this.#state.count}</button>
  `;
}
