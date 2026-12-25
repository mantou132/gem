import { adoptedStyle, attribute, css, customElement, GemElement, html, shadow, template } from '@mantou/gem';
import { createDecoratorTheme, createScopedTheme } from '@mantou/gem/helper/theme';

export const theme = createScopedTheme({ textColor: 'red' }, 'app-theme');

const style = css`
  :scope {
    color: ${theme.textColor};
  }
`;

@customElement('app-themed')
@adoptedStyle(theme)
@adoptedStyle(style)
export class DemoThemedElement extends GemElement {
  @template()
  #render = () => html`<b>themed</b>`;
}

export const themed = () => html`<app-themed></app-themed>`;

const buttonTheme = createDecoratorTheme({ bg: '' }, 'button');

@customElement('app-themed-button')
@shadow()
export class ThemedButton extends GemElement {
  @attribute color: string;

  @buttonTheme()
  #theme = () => ({ bg: this.color || 'red' });

  @template()
  #render = () => html`<button>OK</button>`;
}

export const buttons = () => html`
  <app-themed-button></app-themed-button>
  <app-themed-button color="blue"></app-themed-button>
`;
