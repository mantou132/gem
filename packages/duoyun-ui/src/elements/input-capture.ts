import { createDecoratorTheme } from '@mantou/gem/helper/theme';
import { adoptedStyle, customElement, mounted, part, shadow } from '@mantou/gem/lib/decorators';
import { createState, css, GemElement, html } from '@mantou/gem/lib/element';
import { addListener } from '@mantou/gem/lib/utils';

import { isInputElement } from '../lib/element';
import { getDisplayKey } from '../lib/hotkeys';
import { contentsContainer } from '../lib/styles';
import { theme } from '../lib/theme';

const elementTheme = createDecoratorTheme({ left: '', top: '' });

const style = css`
  .container,
  .circle {
    position: fixed;
    z-index: calc(${theme.popupZIndex} + 3);
    pointer-events: none;
  }
  .container {
    inset-inline: 0;
    bottom: calc(env(safe-area-inset-bottom, 0px) + 2em);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 0.15em 0.5em;
    padding: 0.2em 0.5em;
    background: rgba(0, 0, 0, 0.68);
    color: white;
    font-size: clamp(1.8rem, 5.5vw, 4rem);
    line-height: 1.5;
    text-align: center;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.5);
    user-select: none;
  }
  .kbd {
    font: 600 1em/1.2 system-ui, sans-serif;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  .circle {
    box-sizing: border-box;
    border: 2px solid white;
    border-radius: 50%;
    box-shadow: 0 0 0 2px rgba(17, 20, 27, 0.9);
    width: 2rem;
    aspect-ratio: 1;
    transform: translate(-50%, -50%);
    left: ${elementTheme.left};
    top: ${elementTheme.top};
  }
`;

type State = {
  keys: string[];
  mousePosition: [number, number] | null;
};

@customElement('dy-input-capture')
@adoptedStyle(style)
@adoptedStyle(contentsContainer)
@shadow()
export class DuoyunInputCaptureElement extends GemElement {
  @part static container: string;
  @part static kbd: string;
  @part static pointer: string;

  #state = createState<State>({
    keys: [],
    mousePosition: null,
  });

  #clearTimer?: number;
  #pointerId?: number;

  #clearKeys = () => {
    window.clearTimeout(this.#clearTimer);
    this.#clearTimer = undefined;
    if (this.#state.keys.length) this.#state({ keys: [] });
  };

  #isEditing = (evt: Event) => {
    return evt.composedPath().some((target) => target instanceof HTMLElement && isInputElement(target));
  };

  #onKeydown = (evt: KeyboardEvent) => {
    if (evt.isComposing || this.#isEditing(evt)) return;
    if (!evt.repeat) {
      this.#state({ keys: [...this.#state.keys.slice(-5), evt.code ? getDisplayKey(evt.code) : evt.key] });
    } else if (!this.#state.keys.length) {
      return;
    }
    window.clearTimeout(this.#clearTimer);
    this.#clearTimer = window.setTimeout(this.#clearKeys, 1000);
  };

  #onFocus = (evt: FocusEvent) => {
    if (this.#isEditing(evt)) this.#clearKeys();
  };

  #clearPointer = () => {
    this.#pointerId = undefined;
    if (this.#state.mousePosition) this.#state({ mousePosition: null });
  };

  #onPointerdown = (evt: PointerEvent) => {
    if (this.#pointerId !== undefined) return;
    this.#pointerId = evt.pointerId;
    this.#state({ mousePosition: [evt.clientX, evt.clientY] });
  };

  #onPointermove = (evt: PointerEvent) => {
    if (this.#pointerId === evt.pointerId) {
      this.#state({ mousePosition: [evt.clientX, evt.clientY] });
    }
  };

  #onPointerup = (evt: PointerEvent) => {
    if (this.#pointerId === evt.pointerId) this.#clearPointer();
  };

  #onBlur = () => {
    this.#clearKeys();
    this.#clearPointer();
  };

  @mounted()
  #init = () => {
    const options = { capture: true };
    const removers = [
      addListener(window, 'keydown', this.#onKeydown, options),
      addListener(window, 'focusin', this.#onFocus, options),
      addListener(window, 'pointerdown', this.#onPointerdown, options),
      addListener(window, 'pointermove', this.#onPointermove, options),
      addListener(window, 'pointerup', this.#onPointerup, options),
      addListener(window, 'pointercancel', this.#onPointerup, options),
      addListener(window, 'blur', this.#onBlur),
      addListener(document, 'visibilitychange', () => {
        if (document.hidden) this.#onBlur();
      }),
    ];
    return () => {
      removers.forEach((remove) => remove());
      this.#onBlur();
    };
  };

  @elementTheme()
  #theme = () => {
    const { mousePosition } = this.#state;
    return { left: `${mousePosition?.[0] || 0}px`, top: `${mousePosition?.[1] || 0}px` };
  };

  render = () => {
    const { keys, mousePosition } = this.#state;
    return html`
      <div v-if=${!!keys.length} part=${DuoyunInputCaptureElement.container} class="container" aria-hidden="true">
        ${keys.map((key) => html`<kbd part=${DuoyunInputCaptureElement.kbd} class="kbd">${key}</kbd>`)}
      </div>
      <div
        v-if=${!!mousePosition}
        part=${DuoyunInputCaptureElement.pointer}
        class="circle"
        aria-hidden="true"
      ></div>
    `;
  };
}
