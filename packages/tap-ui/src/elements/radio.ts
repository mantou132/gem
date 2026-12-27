import type { Emitter } from '@mantou/gem/lib/decorators';
import {
  adoptedStyle,
  aria,
  attribute,
  boolattribute,
  customElement,
  effect,
  globalemitter,
  light,
  mounted,
  property,
  shadow,
  slot,
  state,
} from '@mantou/gem/lib/decorators';
import type { TemplateResult } from '@mantou/gem/lib/element';
import { css, GemElement, html } from '@mantou/gem/lib/element';
import { addListener } from '@mantou/gem/lib/utils';

import { commonHandle } from '../lib/hotkeys';
import { focusStyle } from '../lib/styles';
import { theme } from '../lib/theme';

const style = css`
  :host(:where(:not([hidden]))) {
    cursor: default;
    display: inline-flex;
    align-items: center;
    gap: 0.5em;
    line-height: 2;
  }
  :host([disabled]) {
    cursor: not-allowed;
    opacity: 0.3;
  }
  .radio {
    box-sizing: border-box;
    width: 1em;
    aspect-ratio: 1;
    border: 2px solid currentColor;
    color: ${theme.borderColor};
    background-clip: content-box;
    padding: 2px;
    border-radius: 10em;
    transform: scale(1.001);
    transition: background 0.1s;
  }
  :host(:not([disabled])) .radio {
    box-shadow: ${theme.controlShadow};
  }
  :host(:where(:hover, [checked])) .radio {
    color: ${theme.primaryColor};
  }
  :host([checked]) .radio {
    background-color: currentColor;
  }
`;

@customElement('tap-radio')
@adoptedStyle(style)
@adoptedStyle(focusStyle)
@shadow()
@aria({ focusable: true, role: 'radio' })
export class TapRadioElement extends GemElement {
  @slot static unnamed: string;

  @boolattribute checked: boolean;
  @boolattribute disabled: boolean;
  @globalemitter change: Emitter<string>;

  @attribute value: string;
  @attribute label: string;
  @state delegateFocus = true;

  #onClick = () => {
    if (this.disabled) return;
    if (!this.checked) this.change(this.value);
  };

  @mounted()
  #init = () => {
    const removeClick = addListener(this, 'click', this.#onClick);
    const removeKeydown = addListener(this, 'keydown', commonHandle);
    return () => {
      removeClick();
      removeKeydown();
    };
  };

  @effect((i) => [i.checked])
  #updateAria = () => {
    this.internals.ariaChecked = String(this.checked);
  };

  render = () => {
    return html`
      <div class="radio delegate-focus"></div>
      <slot>${this.label}</slot>
    `;
  };
}

// Content can be styled externally. Class names use generated unique identifiers to prevent unintended matching by external rules with the same name.
// List style is enabled by the `tapList` state. Inherited elements can be disabled (e.g., dy-*). List style is not applied when `orientation="horizontal"`.
export const groupStyle = css({
  $: `
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    &:not([orientation='vertical']) {
      gap: 1em;
    }
    &[orientation='vertical'] {
      flex-direction: column;
      align-items: flex-start;
    }
    &:state(tap-list):not([orientation='horizontal']) {
      display: block;
      width: 100%;
      color: ${theme.textColor};
      &:not(:first-of-type) {
        margin-block-start: 0.5em;
      }
    }
  `,
  heading: `
    :state(tap-list):not([orientation='horizontal']) & {
      padding: 0.75em calc(1.0625em / 0.8125) 0.5em;
      font-size: 0.8125em;
      line-height: 1.3;
      color: ${theme.describeColor};
    }
  `,
  // Background is placed on the container. Transparency of disabled items does not affect the background.
  body: `
    display: contents;
    :state(tap-list):not([orientation='horizontal']) & {
      display: block;
      overflow: hidden;
      border-radius: calc(${theme.normalRound} * 3);
      background: ${theme.backgroundColor};
    }
  `,
  item: `
    :state(tap-list):not([orientation='horizontal']) & {
      display: flex;
      align-items: center;
      gap: 0.75em;
      min-height: 3.5em;
      padding: 0.75em 1em;
      box-sizing: border-box;
      position: relative;
      cursor: pointer;
      font-size: 1.0625em;
      line-height: 1.4;
      color: ${theme.highlightColor};
      &:active {
        background: ${theme.hoverBackgroundColor};
      }
      &:not(:last-of-type)::after {
        content: '';
        position: absolute;
        inset-inline-start: calc(1em + 1em + 0.75em);
        inset-inline-end: 0;
        inset-block-end: 0;
        border-block-end: ${theme.hairline} solid ${theme.separatorColor};
        pointer-events: none;
      }
      &[disabled] {
        cursor: not-allowed;
        opacity: 0.3;
        &:active {
          background: none;
        }
      }
    }
  `,
  label: `
    :state(tap-list):not([orientation='horizontal']) & {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  `,
  description: `
    :state(tap-list):not([orientation='horizontal']) & {
      font-size: 0.94em;
      color: ${theme.describeColor};
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  `,
});

export interface Option<T = any> {
  label: string | TemplateResult;
  value?: T;
  description?: string | TemplateResult;
  disabled?: boolean;
}

@customElement('tap-radio-group')
@adoptedStyle(groupStyle)
@aria({ role: 'radiogroup' })
@light({ penetrable: true })
export class TapRadioGroupElement extends GemElement {
  @attribute orientation: 'horizontal' | 'vertical';
  @attribute heading: string;
  @boolattribute disabled: boolean;
  @globalemitter change: Emitter<any>;
  /**Grouped list appearance */
  @state tapList = true;
  @property value?: any;
  @property options?: Option[];

  #onChange = (evt: CustomEvent<string>) => {
    evt.stopPropagation();
    this.change(evt.detail);
  };

  render = () => {
    if (!this.options) return null;
    return html`
      <div class=${groupStyle.heading} v-if=${!!this.heading}>${this.heading}</div>
      <div class=${groupStyle.body}>
        ${this.options.map(
          ({ label, value, disabled, description }) => html`
            <tap-radio
              class=${groupStyle.item}
              ?disabled=${this.disabled || disabled}
              .value=${value ?? label}
              ?checked=${(value ?? label) === this.value}
              @change=${this.#onChange}
            >
              <span class=${groupStyle.label}>${label}</span>
              <span v-if=${!!description} class=${groupStyle.description}>${description}</span>
            </tap-radio>
          `,
        )}
      </div>
    `;
  };
}
