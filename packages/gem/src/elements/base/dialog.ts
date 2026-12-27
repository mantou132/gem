import { aria, attribute, connectStore, state, willMount } from '../../lib/decorators';
import { history } from '../../lib/history';
import { GemElement } from '../../lib/reactive';

const final = Symbol();

/**
 * The dialog declared in the template is opened using the `open` method;
 * Simulate top layer: https://github.com/whatwg/html/issues/4633.
 */
@connectStore(history.store)
@aria({ role: 'dialog', ariaModal: 'true' })
export abstract class GemDialogBaseElement extends GemElement {
  @attribute label: string;
  @state opened: boolean;

  #nextSibling: ChildNode | null;
  #parentElement: Node | null;
  #inertStore: HTMLElement[] = [];

  /**
   * Enter closed state
   */
  #closeHandle = () => {
    this.inert = true;
    this.#inertStore.forEach((e) => (e.inert = false));
    if (this.#nextSibling) {
      this.#nextSibling.before(this);
    } else if (this.#parentElement) {
      this.#parentElement?.appendChild(this);
    }
    this.dispatchEvent(new CustomEvent('close'));
    this.opened = false;
  };

  /**
   * Enter open state
   */
  #openHandle = () => {
    this.hidden = false;
    this.inert = false;
    this.#nextSibling = this.nextSibling;
    this.#parentElement = this.parentElement || this.getRootNode();
    this.#inertStore = ([...document.body.children] as HTMLElement[]).filter((e) => !e.inert);
    this.#inertStore.forEach((e) => (e.inert = true));
    document.body.append(this);
    this.dispatchEvent(new CustomEvent('open'));
    this.opened = true;
  };

  @willMount()
  #init = () => (this.inert = true);

  /**@final */
  open = () => {
    if (this.opened) return;
    this.#openHandle();
    history.push({
      title: this.label,
      open: this.#openHandle,
      close: this.#closeHandle,
      shouldClose: this.shouldClose,
    });
    return final;
  };

  shouldClose() {
    return true;
  }

  /**@final */
  close = () => {
    history.back();
    return final;
  };

  /**
   * @final
   * Skip `shouldClose` forced close
   * Avoid infinite loops in `shouldClose`
   * Delay closure to avoid synchronous operation history
   */
  forceClose = () => {
    this.opened = false;
    setTimeout(this.close, 100);
    return final;
  };
}
