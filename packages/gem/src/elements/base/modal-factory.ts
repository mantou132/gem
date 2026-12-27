import { aria, mounted, shadow } from '../../lib/decorators';
import { history } from '../../lib/history';
import { GemElement } from '../../lib/reactive';
import type { Store } from '../../lib/store';
import { connect, createStore } from '../../lib/store';

const open = Symbol('open mark');
// Static method returns a non-forgable value to prevent subclass overriding
const final = Symbol();

type ModalElement = GemElement & { label: string };

export interface ModalClass<T> extends Omit<typeof GemElement, 'prototype'> {
  new (): ModalElement;
  prototype: ModalElement;
  inertStore: HTMLElement[];
  instance: GemElement | null;
  store: Store<{ [open]: boolean } & T>;
  readonly isOpen: boolean;
  open(opts: T): typeof final;
  close(): typeof final;
  closeHandle(): typeof final;
  shouldClose(): boolean;
}

/**
 * A factory lets callers specify the type parameters of a Confirm-style base class.
 * A store manages component state for the static Confirm API.
 * The returned class manages a single instance.
 * Closing removes the instance immediately, so exit animations are unsupported.
 * Use `mounted` and `unmounted` to implement the open and close callbacks.
 * Simulate top layer: https://github.com/whatwg/html/issues/4633.
 */
export function createModalClass<T extends Record<string, unknown>>(options: T): ModalClass<T> {
  @shadow()
  @aria({ role: 'alertdialog', ariaModal: 'true' })
  class ModalElement extends GemElement {
    static inertStore: HTMLElement[] = [];
    static instance: GemElement | null = null;
    /**
     * @final
     * Modal content and close confirmation state.
     */
    static store = createStore({
      [open]: false,
      ...options,
    });

    /**@final */
    static get isOpen() {
      return this.store[open];
    }

    /**
     * @final
     * Built-in 100ms delay to allow invocation from other Dialog's `shouldClose` method;
     * Browser history is an asynchronous API requiring a longer delay;
     */
    static open(opts: T): typeof final {
      const instance = new this();
      this.instance = instance;
      this.inertStore = ([...document.body.children] as HTMLElement[]).filter((e) => !e.inert);
      this.inertStore.forEach((e) => (e.inert = true));
      document.body.append(instance);
      const changeStore = () => this.store({ [open]: true, ...opts });
      setTimeout(() => {
        changeStore();
        history.push({
          title: instance.label,
          open: changeStore,
          close: this.closeHandle.bind(this),
          shouldClose: this.shouldClose.bind(this),
        });
      }, 100);
      return final;
    }

    /**
     * @final
     * Execute close in UI
     */
    static close(): typeof final {
      history.back();
      return final;
    }

    /**
     * @final
     * Automatically invoke in history
     */
    static closeHandle(): typeof final {
      this.inertStore.forEach((e) => (e.inert = false));
      this.instance?.remove();
      this.store({ [open]: false, ...options });
      return final;
    }

    /**
     * Since browser history manipulation is involved, it is not designed as a Promise.
     */
    static shouldClose() {
      return true;
    }

    label = '';

    @mounted()
    #connectHistory = () => connect(history.store, this.update);

    @mounted()
    #connectStore = () => connect(ModalElement.store, this.update);
  }

  return ModalElement;
}
