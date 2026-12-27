import { adoptedStyle, customElement } from '@mantou/gem/lib/decorators';
import { css } from '@mantou/gem/lib/element';
import { TapSliderElement } from '@mantou/tap-ui/elements/slider';

// Desktop control dimensions align with dy-input and similar components. The label floats above the slider without occupying height, ensuring the slider aligns with other controls in the same row.
const style = css`
  :host(:where(:not([hidden]))) {
    inline-size: 15em;
  }
  :host(:where(:not([hidden]))),
  :host([label]:not([orientation='vertical'])) {
    block-size: calc(2.2em + 2px);
    padding-block-start: 0;
  }
  /* Editable input field */
  .input {
    block-size: calc(2.2em + 2px);
  }
`;

@customElement('dy-slider')
@adoptedStyle(style)
export class DuoyunSliderElement extends TapSliderElement {}
