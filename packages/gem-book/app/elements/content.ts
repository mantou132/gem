import { attribute, customElement, GemElement, html, mounted, shadow, template } from '@mantou/gem';

/**
 * Insert content into other areas of the page, such as `sidebar-before`, `main-before`, `main-after`, `nav-inside`.
 * Inserts into `<head>` when `slot` is not present and removes upon page leave
 *
 * Using a Shadow DOM without slots, child elements are retained but not displayed (default template uses slots)
 */
@customElement('gbp-content')
@shadow()
export class GbpContentElement extends GemElement {
  @attribute method: 'prepend' | 'append';

  @mounted()
  #insert = () => {
    const target = this.slot ? document.querySelector(`[data-gbp-slot="${this.slot}"]`) : document.head;
    const nodes = [...this.childNodes].map((node) => node.cloneNode(true) as ChildNode);
    if (this.method === 'prepend') target?.prepend(...nodes);
    else target?.append(...nodes);
    return () => nodes.forEach((node) => node.remove());
  };

  @template()
  #content = () => html``;
}
