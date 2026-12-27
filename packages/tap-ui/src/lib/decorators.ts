// biome-ignore-all lint/plugin/no_this_effect: Define a decorator

import type { GemElement } from '@mantou/gem/lib/element';
import { connect, createStore } from '@mantou/gem/lib/store';

import { closestElement } from './element';

export function visible<T extends GemElement, V extends () => any>() {
  return (_: any, { addInitializer, access }: ClassFieldDecoratorContext<T, V> | ClassMethodDecoratorContext<T, V>) => {
    addInitializer(function () {
      this.effect(
        () => {
          const fn = access.get.call(this, this).bind(this);
          const handler = () => {
            if (document.visibilityState === 'visible') fn();
          };
          document.addEventListener('visibilitychange', handler);
          return () => document.removeEventListener('visibilitychange', handler);
        },
        () => [],
      );
    });
  };
}

/**
 * Pause the container's `@activeEffect` for descendant elements (e.g., pages in `<tap-stack>` that are not at the top of the stack) by setting the `data-inactive` attribute.
 * Toggle it and update it, so that `@activeEffect` rechecks if the element is active.
 *
 * Does not use `inert`: content behind a modal is non-interactive but still visible, so it should not be paused.
 */
export const activityStore = createStore({});

/** Element not in the subtree of `data-inactive`, crossing Shadow DOM and reflect */
export const isActiveElement = (ele: Element) => !closestElement(ele, '[data-inactive]');

/**
 * Similar to `@effect`, but executes only when the element is active (see `isActiveElement`), for example, not fetching data when the page is not on top of the stack.
 * Execute cleanup function when inactive. Upon reactivation, behave as on first execution (without `oldDeps`), preserving element state.
 *
 * @example
 * ```ts
 * @activeEffect((i) => [i.id])
 * #fetch = ([id]) => {
 *   const ctrl = new AbortController();
 *   fetchDetail(id, ctrl.signal);
 *   return () => ctrl.abort();
 * };
 * ```
 */
export function activeEffect<T extends GemElement, K extends any[] = any[]>(getDep?: (instance: T) => K) {
  return (
    _: any,
    {
      addInitializer,
      access,
    }:
      | ClassFieldDecoratorContext<T, (deps: K, oldDeps?: K) => any>
      | ClassMethodDecoratorContext<T, (deps: K, oldDeps?: K) => any>,
  ) => {
    addInitializer(function (this: T) {
      const callback = access.get.call(this, this).bind(this);
      let active = false;
      // Only update elements whose active status has changed.
      this.effect(
        () => connect(activityStore, () => isActiveElement(this) !== active && this.update()),
        () => [],
      );
      this.effect(
        ([isActive, ...deps]: any[], old?: any[]) => {
          active = isActive;
          if (isActive) return callback(deps as K, old?.[0] ? (old.slice(1) as K) : undefined);
        },
        // Executes every time on update, similar to `@effect()`, when no dependencies are specified.
        () => [isActiveElement(this), ...(getDep ? getDep(this) : [Symbol()])],
      );
    });
  };
}
