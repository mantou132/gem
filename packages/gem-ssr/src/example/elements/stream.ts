import { createState, customElement, GemElement, html, template } from '@mantou/gem';

@customElement('gem-stream-page')
export class GemStreamPageElement extends GemElement {
  #state = createState({ count: 0 });

  @template()
  #content = () => html`
    <button @click=${() => this.#state({ count: this.#state.count + 1 })}>点击测试 · ${this.#state.count}</button>
    <gem-stream-result></gem-stream-result>
    <gem-stream-lazy></gem-stream-lazy>
    <footer elementtiming="footer">页尾 · 观察这条线是否移动</footer>
  `;
}
