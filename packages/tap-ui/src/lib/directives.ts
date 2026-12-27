import type { ElementPart, PartInfo } from '@mantou/gem/lib/directive';
import { Directive, directive, PartType } from '@mantou/gem/lib/directive';

export type RepeatPressAction = () => boolean | void | unknown;

export interface RepeatPressOptions {
  /** Initial long press wait time, default 350ms */
  delay?: number;
  /** Interval between repeated invocations, default 100ms */
  interval?: number;
  /** Is disabled? */
  disabled?: boolean;
  /** The mouse button that was triggered, default 0 (left button) */
  button?: number;
}

class RepeatPressDirective extends Directive {
  #element?: Element;
  #action?: RepeatPressAction;
  #options?: RepeatPressOptions;

  #repeatTimer = 0;
  #intervalTimer = 0;

  constructor(partInfo: PartInfo) {
    super();
    if (partInfo.type !== PartType.ELEMENT) {
      throw new Error('repeatPress can only be used on elements');
    }
  }

  #stop = () => {
    window.clearTimeout(this.#repeatTimer);
    window.clearInterval(this.#intervalTimer);
  };

  #start = (evt: PointerEvent) => {
    if (evt.button !== (this.#options?.button ?? 0) || this.#options?.disabled) return;
    this.#stop();

    if (this.#action?.() === false) return;

    const delay = this.#options?.delay ?? 350;
    const interval = this.#options?.interval ?? 100;

    this.#repeatTimer = window.setTimeout(() => {
      this.#intervalTimer = window.setInterval(() => {
        if (this.#options?.disabled || this.#action?.() === false) {
          this.#stop();
        }
      }, interval);
    }, delay);

    try {
      this.#element?.setPointerCapture(evt.pointerId);
    } catch {
      // In case setPointerCapture fails (e.g. detached or unsupported)
    }
  };

  #onClick = (evt: MouseEvent) => {
    // Keyboard activation (Enter/Space on focused button) triggers click with detail === 0
    if (evt.detail === 0 && !this.#options?.disabled) {
      this.#action?.();
    }
  };

  _$notifyDirectiveConnectionChanged(isConnected: boolean) {
    if (!isConnected) {
      this.#stop();
    }
  }

  update(part: ElementPart, [action, options]: [RepeatPressAction, RepeatPressOptions?]) {
    this.#action = action;
    this.#options = options;

    if (options?.disabled) {
      this.#stop();
    }

    if (this.#element !== part.element) {
      if (this.#element) {
        this.#element.removeEventListener('pointerdown', this.#start as EventListener);
        this.#element.removeEventListener('lostpointercapture', this.#stop);
        this.#element.removeEventListener('pointercancel', this.#stop);
        this.#element.removeEventListener('pointerup', this.#stop);
        this.#element.removeEventListener('click', this.#onClick as EventListener);
      }
      this.#element = part.element;
      this.#element.addEventListener('pointerdown', this.#start as EventListener);
      this.#element.addEventListener('lostpointercapture', this.#stop);
      this.#element.addEventListener('pointercancel', this.#stop);
      this.#element.addEventListener('pointerup', this.#stop);
      this.#element.addEventListener('click', this.#onClick as EventListener);
    }

    return this.render(action, options);
  }

  render(_action: RepeatPressAction, _options?: RepeatPressOptions) {
    return undefined;
  }
}

/**
 * Repeat an action while the user holds the control.
 * - Invoke `action` immediately on press.
 * - After `delay` (350 ms by default), repeat at each `interval` (100 ms by default).
 * - Stop on release, cancellation, loss of focus, or when `action` returns `false`.
 * - Support Space and Enter via keyboard-generated clicks with `detail === 0`.
 */
export const repeatPress = directive(RepeatPressDirective);

export interface LongPressOptions {
  /** Hold for how long to trigger, default 500ms */
  delay?: number;
  /** Is disabled? */
  disabled?: boolean;
  /** Called when triggered and released, during a user gesture (e.g., on iOS, to focus the input when the keyboard is popped up by user interaction). */
  release?: () => void;
}

/** Consider movement beyond this distance as a swipe. No longer trigger */
const LONG_PRESS_MOVE_TOLERANCE = 10;

class LongPressDirective extends Directive {
  #element?: Element;
  #action?: () => void;
  #options?: LongPressOptions;
  #press?: { timer: number; x: number; y: number; fired: boolean };

  constructor(partInfo: PartInfo) {
    super();
    if (partInfo.type !== PartType.ELEMENT) {
      throw new Error('longPress can only be used on elements');
    }
  }

  #cancel = () => {
    if (this.#press) window.clearTimeout(this.#press.timer);
    this.#press = undefined;
  };

  #start = (evt: PointerEvent) => {
    if (evt.button !== 0 || this.#options?.disabled) return;
    this.#cancel();
    const press = {
      x: evt.clientX,
      y: evt.clientY,
      fired: false,
      timer: window.setTimeout(() => {
        press.fired = true;
        this.#action?.();
      }, this.#options?.delay ?? 500),
    };
    this.#press = press;
  };

  #move = (evt: PointerEvent) => {
    const press = this.#press;
    if (press && !press.fired && Math.hypot(evt.clientX - press.x, evt.clientY - press.y) > LONG_PRESS_MOVE_TOLERANCE) {
      this.#cancel();
    }
  };

  #end = () => {
    const fired = this.#press?.fired;
    this.#cancel();
    if (fired) this.#options?.release?.();
  };

  // Long press shows system menu (paste, select word, etc.). Suppress during activation and while triggered but not released.
  #onContextMenu = (evt: Event) => {
    if (!this.#options?.disabled || this.#press?.fired) evt.preventDefault();
  };

  _$notifyDirectiveConnectionChanged(isConnected: boolean) {
    if (!isConnected) {
      this.#cancel();
    }
  }

  update(part: ElementPart, [action, options]: [() => void, LongPressOptions?]) {
    this.#action = action;
    this.#options = options;

    // Keep state once triggered so `release` is still called on release.
    if (options?.disabled && !this.#press?.fired) {
      this.#cancel();
    }

    if (this.#element !== part.element) {
      if (this.#element) {
        this.#element.removeEventListener('pointerdown', this.#start as EventListener);
        this.#element.removeEventListener('pointermove', this.#move as EventListener);
        this.#element.removeEventListener('pointerup', this.#end);
        this.#element.removeEventListener('pointercancel', this.#cancel);
        this.#element.removeEventListener('contextmenu', this.#onContextMenu);
      }
      this.#element = part.element;
      this.#element.addEventListener('pointerdown', this.#start as EventListener);
      this.#element.addEventListener('pointermove', this.#move as EventListener);
      this.#element.addEventListener('pointerup', this.#end);
      this.#element.addEventListener('pointercancel', this.#cancel);
      this.#element.addEventListener('contextmenu', this.#onContextMenu);
    }

    return this.render(action, options);
  }

  render(_action: () => void, _options?: LongPressOptions) {
    return undefined;
  }
}

/**
 * Long press to trigger instruction
 * - Trigger `action` if hold duration exceeds `delay` (default 500ms). Do not trigger if released, canceled, or moved by more than 10px.
 * - Call `release` on release after triggering.
 * - Shield system long-press menu when not disabled
 */
export const longPress = directive(LongPressDirective);
