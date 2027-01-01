import { createDecoratorTheme } from '@mantou/gem/helper/theme';
import {
  adoptedStyle,
  boolattribute,
  customElement,
  effect,
  mounted,
  part,
  property,
  shadow,
} from '@mantou/gem/lib/decorators';
import { createState, css, GemElement, html } from '@mantou/gem/lib/element';
import { addListener, partMap } from '@mantou/gem/lib/utils';

import { isInputElement } from '../lib/element';
import { getDisplayKey } from '../lib/hotkeys';
import { contentsContainer } from '../lib/styles';
import { theme } from '../lib/theme';

import './paragraph';

const elementTheme = createDecoratorTheme({ left: '', top: '' });

const style = css`
  .container,
  .circle {
    position: fixed;
    z-index: calc(${theme.popupZIndex} + 3);
    pointer-events: none;
  }
  .container {
    font-size: 4em;
    left: 0;
    right: 0;
    bottom: 2em;
    text-align: center;
    white-space: nowrap;
    background: rgba(0, 0, 0, calc(${theme.maskAlpha} + 0.4));
    line-height: 2;
  }
  .kbd {
    background: transparent;
    color: white;
  }
  .circle {
    border: 2px solid red;
    border-radius: 10em;
    width: 2.5em;
    aspect-ratio: 1;
    transform: translate(-50%, -50%);
    left: ${elementTheme.left};
    top: ${elementTheme.top};
  }
`;

type CapturedKey = {
  id: string;
  label: string;
  pressed: boolean;
};

type State = {
  keys: CapturedKey[];
  mousePosition: [number, number] | null;
};

const defaultReleaseDelay = 1000;
const maxReleasedKeys = 8;

@customElement('dy-input-capture')
@adoptedStyle(style)
@adoptedStyle(contentsContainer)
@shadow()
export class DuoyunInputCaptureElement extends GemElement {
  @part static container: string;
  @part static kbd: string;
  @part static pressed: string;
  @part static pointer: string;

  /** Currently pressed labels supplied by an external input source. Undefined captures the keyboard. */
  @property keys?: readonly string[];
  /** Time in milliseconds for which a released label remains visible. */
  @property releaseDelay = defaultReleaseDelay;
  /** Disable the pointer indicator independently of keyboard capture. */
  @boolattribute pointerDisabled: boolean;

  #state = createState<State>({
    keys: [],
    mousePosition: null,
  });

  #controlled = false;
  #releaseTimers = new Map<string, number>();
  #pointerId?: number;

  #clearKeys = () => {
    this.#releaseTimers.forEach((timer) => window.clearTimeout(timer));
    this.#releaseTimers.clear();
    if (this.#state.keys.length) this.#state({ keys: [] });
  };

  #pressKey = (id: string, label: string) => {
    const timer = this.#releaseTimers.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      this.#releaseTimers.delete(id);
    }
    const keys = this.#state.keys;
    const index = keys.findIndex((key) => key.id === id);
    const key = { id, label, pressed: true };
    if (index === -1) {
      this.#state({ keys: [...keys, key] });
    } else if (!keys[index].pressed || keys[index].label !== label) {
      this.#state({ keys: keys.map((oldKey, i) => (i === index ? key : oldKey)) });
    }
  };

  #releaseKey = (id: string) => {
    if (!this.#state.keys.some((key) => key.id === id && key.pressed)) return;
    this.#state({ keys: this.#state.keys.map((key) => (key.id === id ? { ...key, pressed: false } : key)) });
    const delay = Number.isFinite(this.releaseDelay) ? Math.max(0, this.releaseDelay) : defaultReleaseDelay;
    this.#releaseTimers.set(
      id,
      window.setTimeout(() => {
        this.#releaseTimers.delete(id);
        this.#state({ keys: this.#state.keys.filter((key) => key.id !== id) });
      }, delay),
    );
    // Keep rapid key sequences readable without discarding any held key.
    if (this.#releaseTimers.size > maxReleasedKeys) {
      const oldest = this.#releaseTimers.keys().next().value!;
      window.clearTimeout(this.#releaseTimers.get(oldest));
      this.#releaseTimers.delete(oldest);
      this.#state({ keys: this.#state.keys.filter((key) => key.id !== oldest) });
    }
  };

  @effect((i) => [i.keys])
  #syncKeys = () => {
    const keys = this.keys;
    if (this.#controlled !== (keys !== undefined)) {
      this.#clearKeys();
      this.#controlled = keys !== undefined;
    }
    if (!keys) return;
    const pressed = new Set(keys);
    this.#state.keys.forEach((key) => {
      if (!pressed.has(key.id)) this.#releaseKey(key.id);
    });
    pressed.forEach((label) => this.#pressKey(label, label));
  };

  #isEditing = (evt: Event) => {
    return evt.composedPath().some((target) => target instanceof HTMLElement && isInputElement(target));
  };

  #onKeydown = (evt: KeyboardEvent) => {
    if (this.keys !== undefined || evt.repeat || evt.isComposing || this.#isEditing(evt)) return;
    const id = evt.code || evt.key;
    this.#pressKey(id, evt.code ? getDisplayKey(evt.code) : evt.key);
  };

  #onKeyup = (evt: KeyboardEvent) => {
    if (this.keys === undefined) this.#releaseKey(evt.code || evt.key);
  };

  #onFocus = (evt: FocusEvent) => {
    if (this.keys === undefined && this.#isEditing(evt)) this.#clearKeys();
  };

  #clearPointer = () => {
    this.#pointerId = undefined;
    if (this.#state.mousePosition) this.#state({ mousePosition: null });
  };

  #onPointerdown = (evt: PointerEvent) => {
    if (this.pointerDisabled || this.#pointerId !== undefined) return;
    this.#pointerId = evt.pointerId;
    this.#state({ mousePosition: [evt.clientX, evt.clientY] });
  };
  #onPointermove = (evt: PointerEvent) => {
    if (!this.pointerDisabled && this.#pointerId === evt.pointerId) {
      this.#state({ mousePosition: [evt.clientX, evt.clientY] });
    }
  };
  #onPointerup = (evt: PointerEvent) => {
    if (this.#pointerId === evt.pointerId) this.#clearPointer();
  };

  @effect((i) => [i.pointerDisabled])
  #syncPointer = () => {
    if (this.pointerDisabled) this.#clearPointer();
  };

  #onBlur = () => {
    if (this.keys === undefined) this.#clearKeys();
    this.#clearPointer();
  };

  @mounted()
  #init = () => {
    const options = { capture: true };
    const removers = [
      addListener(window, 'keydown', this.#onKeydown, options),
      addListener(window, 'keyup', this.#onKeyup, options),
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
      this.#clearKeys();
      this.#clearPointer();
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
      <dy-paragraph v-if=${!!keys.length} part=${DuoyunInputCaptureElement.container} class="container" aria-hidden="true">
        ${keys.map(
          ({ label, pressed }) =>
            html`<kbd
              part=${partMap({ [DuoyunInputCaptureElement.kbd]: true, [DuoyunInputCaptureElement.pressed]: pressed })}
              class="kbd"
              ?data-pressed=${pressed}
            >${label}</kbd>`,
        )}
      </dy-paragraph>
      <div
        v-if=${!!mousePosition && !this.pointerDisabled}
        part=${DuoyunInputCaptureElement.pointer}
        class="circle"
        aria-hidden="true"
      ></div>
    `;
  };
}
