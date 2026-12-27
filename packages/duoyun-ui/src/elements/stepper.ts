import { adoptedStyle, customElement } from '@mantou/gem/lib/decorators';
import { css } from '@mantou/gem/lib/element';
import { TapStepperElement } from '@mantou/tap-ui/elements/stepper';

// Desktop control height aligns with dy-button, dy-select, and similar components.
const style = css`
  :host(:where(:not([hidden]))) {
    block-size: calc(2.2em + 2px);
  }
`;

@customElement('dy-stepper')
@adoptedStyle(style)
export class DuoyunStepperElement extends TapStepperElement {}
