import { adoptedStyle, css, customElement, GemElement, html, mounted, state, template } from '@mantou/gem';

import { server } from '../../decorators';

// CSS state is set by the server. After client state recovery, the first effect is skipped and restoration occurs only from SSR output.
@customElement('app-css-state')
@adoptedStyle(css`
  :scope:state(open) {
    color: red;
  }
`)
export class DemoCSSStateElement extends GemElement {
  @state open: boolean;

  @server()
  @mounted()
  #open = () => {
    this.open = true;
  };

  @template()
  #render = () => html`content`;
}

export const cssState = () => html`<app-css-state></app-css-state>`;
