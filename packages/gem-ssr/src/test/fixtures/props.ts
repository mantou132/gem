import { customElement, GemElement, html, property, template } from '@mantou/gem';

export const renders: string[] = [];

// Child elements are defined first and are upgraded before the parent element during hydration (jsdom does not support declarative ShadowDOM; Light DOM is used instead).
@customElement('app-props-child')
export class DemoPropsChildElement extends GemElement {
  @property item?: { name: string };

  @template()
  #render = () => {
    renders.push(this.item?.name ?? '');
    if (!this.item) return html`<i>empty</i>`;
    return html`<b>${this.item.name}</b>`;
  };
}

@customElement('app-props-parent')
export class DemoPropsParentElement extends GemElement {
  @template()
  #render = () => html`<app-props-child .item=${{ name: 'a' }}></app-props-child>`;
}

export const props = () => html`<app-props-parent></app-props-parent>`;
