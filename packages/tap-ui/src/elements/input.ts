import type { Emitter } from '@mantou/gem/lib/decorators';
import {
  adoptedStyle,
  aria,
  attribute,
  boolattribute,
  customElement,
  effect,
  emitter,
  globalemitter,
  mounted,
  numattribute,
  part,
  property,
  shadow,
  state,
} from '@mantou/gem/lib/decorators';
import type { TemplateResult } from '@mantou/gem/lib/element';
import { createRef, css, GemElement, html } from '@mantou/gem/lib/element';

import { commonHandle, hotkeys } from '../lib/hotkeys';
import { icons } from '../lib/icons';
import { clamp } from '../lib/number';
import { NUMBER } from '../lib/patterns';
import { focusStyle } from '../lib/styles';
import { theme } from '../lib/theme';
import { throttle } from '../lib/timer';

import './use';

type DataListItem = { label: string | TemplateResult; value?: any };
export type DataList = DataListItem[];

class InputHistory {
  current: number;
  values: string[];
  #input: TapInputElement;

  constructor(input: TapInputElement) {
    this.#input = input;
    this.current = 0;
    this.values = [''];
  }

  undo = () => {
    if (this.current > 0) {
      this.current--;
      this.#input.change(this.values[this.current]);
    }
  };

  redo = () => {
    if (this.current < this.values.length - 1) {
      this.current++;
      this.#input.change(this.values[this.current]);
    }
  };

  save = throttle(() => {
    const { value } = this.#input;
    if (value !== this.values[this.current]) {
      this.values = [...this.values.slice(0, this.current + 1), value];
      this.current++;
    }
  }, 300);
}

const style = css`
  :host(:where(:not([hidden]))) {
    font-size: 0.875em;
    inline-size: 100%;
    position: relative;
    display: inline-flex;
    align-items: stretch;
    line-height: 1;
    background-color: transparent;
    box-sizing: border-box;
    border: 1px solid ${theme.borderColor};
    border-radius: ${theme.normalRound};
    caret-color: ${theme.primaryColor};
    outline: none;
    overflow: hidden;
  }
  :host(:not([disabled])) {
    box-shadow: ${theme.controlShadow};
  }
  :host(:not([type='textarea'])) {
    block-size: 2.5rem;
  }
  :host(:where(:focus-within, :hover)) {
    border-color: ${theme.primaryColor};
  }
  :host([disabled]) {
    cursor: not-allowed;
    border-color: transparent;
    background: ${theme.disabledColor};
  }
  :host([readonly]) {
    cursor: default;
  }
  .input {
    outline: none;
    cursor: inherit;
    font: inherit;
    text-align: inherit;
    line-height: 1.5;
    color: inherit;
    inline-size: 100%;
    padding-inline: 0.5em;
    border: none;
    border-radius: inherit;
    background-clip: text;
    resize: none;
    field-sizing: inherit;
    user-select: text;
    -webkit-user-select: text;
  }
  textarea {
    min-height: 5em;
  }
  .input::-webkit-contacts-auto-fill-button,
  .input::-webkit-calendar-picker-indicator,
  .input::-webkit-search-decoration,
  .input::-webkit-search-cancel-button,
  .input::-webkit-search-results-button,
  .input::-webkit-search-results-decoration {
    display: none !important;
    visibility: hidden;
    pointer-events: none;
    height: 0;
    width: 0;
    margin: 0;
  }
  .icon,
  .clear {
    inline-size: 1.25em;
    flex-shrink: 0;
  }
  .icon {
    margin-inline-start: 0.5em;
  }
  .clear {
    opacity: 0.2;
    padding-inline: 0.35em;
    margin-inline-start: -0.35em;
    transition: opacity 0.1s;
  }
  :host(:where([disabled], [readonly], :not(:focus-within, :hover))) .clear {
    display: none;
  }
  .clear:hover {
    opacity: 0.4;
  }
  .input::placeholder {
    color: ${theme.describeColor};
  }

  @media (hover: none) {
    .clear {
      display: block;
    }
  }
`;

@customElement('tap-input')
@adoptedStyle(style)
@adoptedStyle(focusStyle)
@shadow({ delegatesFocus: true })
export class TapInputElement extends GemElement {
  @part static input: string;
  @part static clear: string;

  @globalemitter change: Emitter<string>;
  @emitter clear: Emitter<string>;

  @attribute name: string;
  @attribute value: string;
  @attribute type: 'search' | 'password' | 'email' | 'url' | 'tel' | 'text' | 'textarea' | 'number';
  @attribute placeholder: string;
  @boolattribute spellcheck: boolean;
  @boolattribute required: boolean;
  @boolattribute disabled: boolean;
  @boolattribute readonly: boolean;
  @boolattribute autofocus: boolean;
  @boolattribute clearable: boolean;
  @boolattribute alwayclearable: boolean;
  @numattribute rows: number;
  @numattribute step: number;
  @numattribute min: number;
  @numattribute max: number;

  @property dataList?: DataList;
  @property icon?: string | Element | DocumentFragment;

  @state filled: boolean;
  @state composing: boolean;

  #inputRef = createRef<HTMLInputElement>();

  get #type() {
    // https://html.spec.whatwg.org/multipage/input.html#do-not-apply
    return !this.type || this.type === 'number' ? 'text' : this.type;
  }

  get #isNumberType() {
    return this.type === 'number';
  }

  get #rows() {
    return this.rows || 5;
  }

  get #step() {
    return this.step || 1;
  }

  get #min() {
    return this.attributes.min ? this.min : -Infinity;
  }

  get #max() {
    return this.attributes.max ? this.max : Infinity;
  }

  #nextState = {
    value: '',
    selectionStart: 0,
    selectionEnd: 0,
  };

  #isNumberNotChange = (value: string, nextValue: string) => {
    if (this.#isNumberType) {
      const isZero = value === '0' && nextValue === '';
      const isEqual = Number(value) === Number(nextValue);
      return isZero || isEqual;
    }
  };

  #isNumberInvalid = (value: string) => {
    if (this.#isNumberType) {
      return !NUMBER.test(value);
    }
  };

  #editing = false;

  #inputHandle = () => {
    if (!this.composing) {
      const { value: element } = this.#inputRef;
      if (!element) return;
      const { value, selectionStart, selectionEnd } = element;
      // `value` mission `2.`?

      // number decimal point
      if (value === this.value) {
        return;
      }
      if (this.#isNumberNotChange(this.value, value)) {
        return;
      }
      // `2..` auto convert to `2`
      if (value && this.#isNumberInvalid(value)) {
        element.value = this.value;
        return;
      }
      this.#nextState = {
        value,
        selectionStart: selectionStart || 0,
        selectionEnd: selectionEnd || 0,
      };
      element.value = this.value;
      this.change(value);
      this.#editing = true;
      setTimeout(() => {
        this.#editing = false;
        this.#history.save();
      });
    }
  };

  #compositionstartHandle = () => {
    this.composing = true;
  };

  #compositionendHandle = () => {
    // https://bugs.chromium.org/p/chromium/issues/detail?id=1263817
    this.composing = false;
    this.#inputHandle();
  };

  #onClear = async (evt: Event) => {
    evt.stopPropagation();
    this.clear('');
    this.#history.save();
    // After the click handler is triggered, focus will be set on the target.
    await Promise.resolve();
    this.focus();
  };

  #history = new InputHistory(this);

  #onKeyDown = (evt: KeyboardEvent) => {
    const nextValue = (n: number) => String(clamp(this.#min, Number(this.value || this.min) + n, this.#max));
    hotkeys({
      esc: () => {
        // Chrome: When ESC is pressed on the search input box, an event with input value '' is triggered.
        // Prevent the default action here.
      },
    })(evt);
    if (this.type === 'number') {
      hotkeys(
        {
          up: () => this.change(nextValue(this.#step)),
          down: () => this.change(nextValue(-this.#step)),
        },
        { stopPropagation: true },
      )(evt);
    }
    hotkeys(
      {
        'ctrl+z,command+z': () => this.#history.undo(),
        'ctrl+shift+z,command+shift+z': () => this.#history.redo(),
      },
      { stopPropagation: true },
    )(evt);
  };

  @mounted()
  #autoFocus = () => this.autofocus && this.focus();

  @effect((i) => [i.value])
  #updateState = () => {
    const { value: element } = this.#inputRef;
    if (!element) return;
    const { value, selectionStart, selectionEnd } = this.#nextState;
    if (this.value === value) {
      element.value = value;
      // Types like `email` do not support selection; they are read as `null` and will throw an error upon assignment.
      if (element.selectionStart !== null) element.setSelectionRange(selectionStart, selectionEnd);
    } else {
      if (this.#editing && this.#isNumberNotChange(this.value, value)) {
        element.value = value;
      } else {
        element.value = this.value;
      }
    }
    this.filled = !!element.value;
  };

  render() {
    return html`
      <tap-use v-if=${!!this.icon} class="icon" .element=${this.icon}></tap-use>
      ${
        this.#type === 'textarea'
          ? html`
            <textarea
              ${this.#inputRef}
              class="input"
              part=${TapInputElement.input}
              spellcheck=${this.spellcheck}
              placeholder=${this.placeholder}
              ?disabled=${this.disabled}
              ?readonly=${this.readonly}
              ?required=${this.required}
              @input=${this.#inputHandle}
              @compositionstart=${this.#compositionstartHandle}
              @compositionend=${this.#compositionendHandle}
              @keydown=${this.#onKeyDown}
              rows=${this.#rows}
            ></textarea>
          `
          : html`
            <input
              ${this.#inputRef}
              type=${this.#type}
              class="input"
              part=${TapInputElement.input}
              spellcheck=${this.spellcheck}
              name=${this.name}
              placeholder=${this.placeholder}
              ?disabled=${this.disabled}
              ?readonly=${this.readonly}
              ?required=${this.required}
              @input=${this.#inputHandle}
              @compositionstart=${this.#compositionstartHandle}
              @compositionend=${this.#compositionendHandle}
              @keydown=${this.#onKeyDown}
              list="datalist"
            />
          `
      }
      <datalist v-if=${!!this.dataList} id="datalist">
        ${this.dataList?.map(({ value, label }) => html`<option value=${value ?? label}>${label}</option>`)}
      </datalist>
      <tap-use
        v-if=${this.clearable && !this.readonly && (this.alwayclearable || !!this.value)}
        role="button"
        tabindex=${-Number(this.disabled)}
        aria-disabled=${this.disabled}
        @keydown=${commonHandle}
        @click=${this.#onClear}
        part=${TapInputElement.clear}
        class="clear"
        .element=${icons.close}
      ></tap-use>
    `;
  }
}

const inputGroupStyle = css`
  :scope {
    display: flex;

    :where(tap-input, tap-select, tap-date-picker):where(:focus, :focus-within, :hover, :state(active)) {
      position: relative;
      z-index: 1;
    }
    > * {
      flex-grow: 10;
      width: 0;
    }
    > :not(:last-child) {
      border-top-right-radius: 0;
      border-bottom-right-radius: 0;
    }
    > :nth-child(n + 2),
    /* > tap-tooltip > tap-button */
    > tap-tooltip:last-child > * {
      margin-inline-start: -1px;
      border-top-left-radius: 0;
      border-bottom-left-radius: 0;
    }
  }
`;

@customElement('tap-input-group')
@adoptedStyle(inputGroupStyle)
@aria({ role: 'group' })
export class TapInputGroupElement extends GemElement {}
