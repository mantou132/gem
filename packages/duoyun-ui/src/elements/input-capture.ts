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

const elementTheme = createDecoratorTheme({ left: '', top: '' });

const style = css`
  .container,
  .circle {
    position: fixed;
    z-index: calc(${theme.popupZIndex} + 3);
    pointer-events: none;
  }
  .container {
    left: 50%;
    bottom: calc(env(safe-area-inset-bottom, 0px) + 1rem);
    transform: translateX(-50%);
    box-sizing: border-box;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 0.35em;
    width: max-content;
    max-width: calc(100vw - 2rem);
    padding: 0.35em;
    border: 1px solid rgba(255, 255, 255, 0.25);
    border-radius: 0.6em;
    background: rgba(17, 20, 27, 0.88);
    box-shadow: 0 0.2em 0.6em rgba(0, 0, 0, 0.25);
    font-size: clamp(1rem, 2.4vw, 1.5rem);
    line-height: 1.2;
    user-select: none;
  }
  .kbd {
    box-sizing: border-box;
    min-width: 1.8em;
    padding: 0.25em 0.5em;
    border: 1px solid rgba(255, 255, 255, 0.4);
    border-radius: 0.35em;
    background: #303641;
    color: white;
    font: 600 1em/1.2 system-ui, sans-serif;
    text-align: center;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  .kbd[data-pressed] {
    background: #f5f7fa;
    border-color: #f5f7fa;
    color: #171a21;
    box-shadow: inset 0 -0.12em 0 rgba(0, 0, 0, 0.2);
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
      <div v-if=${!!keys.length} part=${DuoyunInputCaptureElement.container} class="container" aria-hidden="true">
        ${keys.map(
          ({ label, pressed }) =>
            html`<kbd
              part=${partMap({ [DuoyunInputCaptureElement.kbd]: true, [DuoyunInputCaptureElement.pressed]: pressed })}
              class="kbd"
              ?data-pressed=${pressed}
            >${label}</kbd>`,
        )}
      </div>
      <div
        v-if=${!!mousePosition && !this.pointerDisabled}
        part=${DuoyunInputCaptureElement.pointer}
        class="circle"
        aria-hidden="true"
      ></div>
    `;
  };
}
