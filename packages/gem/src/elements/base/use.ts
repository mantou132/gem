import { adoptedStyle, attribute, property, shadow, state, template } from '../../lib/decorators';
import { css, GemElement, html } from '../../lib/reactive';
import { isServer } from '../../lib/server';

const styles = css`
  :host(:where(:not([hidden]))) {
    position: relative;
    display: inline-flex;
    align-items: center;
  }
  svg {
    width: 100%;
    height: 100%;
  }
`;

const eleCache = new Map<string, HTMLTemplateElement>();
const stringsCache = new Map<string, TemplateStringsArray>();
/**
 * The `<use>` element in SVG cannot penetrate Shadow DOM.
 * This element is used to simulate `<use>`.
 * Since it's a copied element, it cannot automatically update like `<use>`.
 * slot supports adding effects such as ripple and badge to an icon.
 */
@shadow()
@adoptedStyle(styles)
export class GemUseElement extends GemElement {
  @attribute selector: string; // CSS selectors
  @property root?: HTMLElement | Document | ShadowRoot;
  @property element?: string | DocumentFragment | Element;

  @state active: boolean;

  #getContent = () => {
    const ele = this.element || (this.selector ? (this.root || document).querySelector(this.selector) : null);
    // SSR has no DOM. Outputs strings as a static template.
    if (typeof ele === 'string' && isServer) {
      let strings = stringsCache.get(ele);
      if (!strings) {
        strings = Object.assign([ele], { raw: [ele] });
        stringsCache.set(ele, strings);
      }
      return html(strings);
    }
    if (typeof ele === 'string') {
      let temp = eleCache.get(ele);
      if (!temp) {
        temp = document.createElement('template');
        temp.innerHTML = ele;
        eleCache.set(ele, temp);
      }
      return temp.content.cloneNode(true);
    } else if (ele instanceof HTMLTemplateElement) {
      return ele.content.cloneNode(true);
    } else {
      return ele?.cloneNode(true);
    }
  };

  @template()
  #content = () => {
    return html`${this.#getContent()}<slot></slot>`;
  };
}
