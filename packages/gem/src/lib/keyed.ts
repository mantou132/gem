import { Directive, directive } from './directive';
import type { ChildPart } from './lit-html';
import { setCommittedValue } from './repeat';

const INITIAL = Symbol();

class KeyedDirective extends Directive {
  #key: unknown = INITIAL;

  render(_key: unknown, value: unknown) {
    return value;
  }

  // Do not clear during initial render. Reuse SSR content during hydration.
  update(part: ChildPart, [key, value]: [unknown, unknown]) {
    if (this.#key !== INITIAL && key !== this.#key) setCommittedValue(part);
    this.#key = key;
    return value;
  }
}

/**
 * When `key` changes, discard the original DOM and re-create the content, even if the template remains the same, such as when page parameters change.
 *
 * @example
 * ```ts
 * html`${keyed(this.id, html`<my-editor .id=${this.id}></my-editor>`)}`;
 * ```
 */
export const keyed = /*#__PURE__*/ directive(KeyedDirective) as (key: unknown, value: unknown) => unknown;
