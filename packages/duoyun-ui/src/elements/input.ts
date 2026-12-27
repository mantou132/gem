import { adoptedStyle, customElement } from '@mantou/gem/lib/decorators';
import { css } from '@mantou/gem/lib/element';
import { TapInputElement, TapInputGroupElement } from '@mantou/tap-ui/elements/input';

export type { DataList } from '@mantou/tap-ui/elements/input';

// Desktop control size consistent with dy-button, dy-select, and similar components.
const style = css`
  :host(:where(:not([hidden]))) {
    inline-size: 15em;
  }
  :host(:not([type='textarea'])) {
    block-size: calc(2.2em + 2px);
  }
`;

@customElement('dy-input')
@adoptedStyle(style)
export class DuoyunInputElement extends TapInputElement {}

@customElement('dy-input-group')
export class DuoyunInputGroupElement extends TapInputGroupElement {}
