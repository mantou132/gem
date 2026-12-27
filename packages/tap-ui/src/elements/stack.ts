import type { Emitter } from '@mantou/gem/lib/decorators';
import {
  adoptedStyle,
  boolattribute,
  customElement,
  effect,
  emitter,
  mounted,
  numattribute,
  template,
  willMount,
} from '@mantou/gem/lib/decorators';
import type { TemplateResult } from '@mantou/gem/lib/element';
import { createRef, css, GemElement, html, repeat } from '@mantou/gem/lib/element';
import { history } from '@mantou/gem/lib/history';
import { connect, createStore } from '@mantou/gem/lib/store';
import { classMap, styleMap } from '@mantou/gem/lib/utils';

import { activityStore } from '../lib/decorators';
import { easeOutCubic } from '../lib/easing';
import { closestElement, containsElement } from '../lib/element';
import { clamp } from '../lib/number';
import { theme } from '../lib/theme';
import type { PanEventDetail, SwipeEventDetail } from './gesture';
import type { TapPageElement } from './page';

export type StackReplaceOptions = {
  /**Number of bottom pages to keep; default all but the top, e.g. `1` replaces everything above the root page */
  keep?: number;
};

export type StackPopOptions = {
  /**Number of bottom pages to keep; default all but the top, e.g. `1` pops everything above the root page */
  keep?: number;
  /**Play exit animation; default follows the top page's `animated` option */
  animated?: boolean;
};

export type StackPushOptions = {
  content: string | number | TemplateResult | Element | Element[];
  /**Play enter animation; default `true` */
  animated?: boolean;
  /**Enable swipe-to-close; default `true` */
  gesture?: boolean;
  /**Push into history stack; default `true` */
  history?: boolean;
  keepAlive?: boolean;
};

/** Match iOS / WeChat navigation timing */
const STACK_DURATION = 350;
const STACK_DURATION_MIN = 140;
/** Covered page rests at -30% width (iOS parallax) */
const STACK_PARALLAX = 0.3;

const style = css`
  :scope {
    position: absolute;
    inset: 0;
    z-index: 1;
    overflow: hidden;
    transform-origin: center top;
  }
  :scope[auto-height] {
    display: block;
    position: relative;
  }
  :scope[inert] {
    pointer-events: none;
  }
  .page {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    background: ${theme.backgroundColor};
    will-change: transform;
  }
  .top {
    box-shadow: -2px 0 16px rgb(0 0 0 / 0.08);
  }
  /** Dim layer over the covered page; composited opacity instead of per-frame inherited custom props */
  .mask {
    position: absolute;
    inset: 0;
    background: black;
    opacity: 0;
    pointer-events: none;
    z-index: calc(${theme.popupZIndex} + 3);
    will-change: opacity;
  }
`;

@customElement('tap-stack')
@adoptedStyle(style)
export class TapStackElement extends GemElement {
  @boolattribute disableHistory: boolean;
  @boolattribute autoHeight: boolean;
  @numattribute maxHeight: number;

  /**Closing the root page: `pop()` with only the root page left, or swiping back on it; the root page stays, and nothing is below it, so it doesn't follow the finger */
  @emitter rootClose: Emitter<null>;

  static instance?: TapStackElement;

  static push(options: StackPushOptions) {
    const stack = (TapStackElement.instance ??= new TapStackElement());
    stack.push(options);
    if (!stack.isConnected) document.body.append(stack);
  }

  static replace(options: StackPushOptions, replaceOptions?: StackReplaceOptions) {
    const stack = (TapStackElement.instance ??= new TapStackElement());
    stack.replace(options, replaceOptions);
    if (!stack.isConnected) document.body.append(stack);
  }

  static pop(options?: StackPopOptions) {
    if (!TapStackElement.instance) return;
    TapStackElement.instance.pop(options);
  }

  static inCurrentStack(ele: HTMLElement) {
    const stack = closestElement(ele, TapStackElement);
    if (!stack) return false;
    const topPage = stack.#topPageRef.value;
    return !!topPage && containsElement(topPage, ele);
  }

  static getClosestStack(ele?: Element) {
    if (!ele) return;
    return closestElement<TapStackElement>(ele, 'tap-stack') ?? undefined;
  }

  #topPageRef = createRef<HTMLElement>();
  #belowPageRef = createRef<HTMLElement>();
  #store = createStore({ pages: [] as StackPushOptions[], offset: 0, sheetProgress: 0 });
  #busy = false;
  #closeSpeed = 0;
  /**Swipe distance on the root page, which stays in place */
  #rootPan = 0;
  #animFrame = 0;
  #animResolve?: (completed: boolean) => void;
  #pageHeights = new WeakMap<StackPushOptions, number>();

  /**Only the root page is left */
  get #atRoot() {
    return this.#store.pages.length === 1;
  }

  #duration = (distance: number, width: number, speed = 0) => {
    if (speed > 0) {
      return clamp(STACK_DURATION_MIN, distance / speed, STACK_DURATION);
    }
    return clamp(STACK_DURATION_MIN, STACK_DURATION * (distance / (width || 1)), STACK_DURATION);
  };

  #getPageHeight = (page: StackPushOptions, el?: HTMLElement | null): number => {
    const cached = this.#pageHeights.get(page);
    if (cached) return cached;
    if (el) {
      const tapPage = (el.querySelector('tap-page') ||
        el.firstElementChild?.shadowRoot?.querySelector('tap-page')) as TapPageElement | null;
      const measured = Math.min(this.maxHeight || 9e9, tapPage?.contentHeight || el.scrollHeight || el.offsetHeight);
      if (measured > 0) {
        this.#pageHeights.set(page, measured);
        return measured;
      }
    }
    return 0;
  };

  #applyHeight = (height: number) => {
    this.style.height = `${height}px`;
  };

  #syncHeight = (offset: number) => {
    if (!this.autoHeight) return;
    const { pages } = this.#store;
    const top = pages.at(-1);
    const belowTop = pages.at(-2);
    if (!top) return;

    const hTop = this.#getPageHeight(top, this.#topPageRef.value);
    if (!belowTop) {
      if (hTop > 0) this.#applyHeight(hTop);
      return;
    }

    const hBelow = this.#getPageHeight(belowTop, this.#belowPageRef.value);
    const width = this.clientWidth || innerWidth;
    const progress = clamp(0, offset / (width || 1), 1);
    this.#applyHeight(Math.round(hTop + (hBelow - hTop) * progress));
  };

  #cancelAnimate = () => {
    if (this.#animFrame) {
      cancelAnimationFrame(this.#animFrame);
      this.#animFrame = 0;
    }
    const resolve = this.#animResolve;
    this.#animResolve = undefined;
    resolve?.(false);
  };

  #animateOffset = (from: number, to: number, { duration = STACK_DURATION } = {}) => {
    this.#cancelAnimate();
    this.#store({ offset: from });
    this.#syncHeight(from);
    const start = performance.now();
    return new Promise<boolean>((resolve) => {
      this.#animResolve = resolve;
      const tick = (now: number) => {
        const t = Math.min(1, (now - start) / duration);
        const offset = from + (to - from) * easeOutCubic(t);
        this.#store({ offset });
        this.#syncHeight(offset);
        if (t < 1) {
          this.#animFrame = requestAnimationFrame(tick);
        } else {
          this.#animFrame = 0;
          this.#animResolve = undefined;
          resolve(true);
        }
      };
      this.#animFrame = requestAnimationFrame(tick);
    });
  };

  #enter = async (page: StackPushOptions) => {
    await new Promise((res) => requestAnimationFrame(res));
    if (this.#busy || this.#store.pages.at(-1) !== page) return;
    const el = this.#topPageRef.value;
    if (!el) return;
    this.#busy = true;
    const from = this.#store.offset || el.offsetWidth;
    if (!(await this.#animateOffset(from, 0))) return;
    this.#busy = false;
  };

  #push = (page: StackPushOptions) => {
    if (this.#store.pages.includes(page)) return;
    const animated = page.animated !== false;
    this.#store({
      pages: [...this.#store.pages, page],
      ...(animated ? { offset: this.clientWidth || innerWidth } : null),
    });
    if (animated) queueMicrotask(() => this.#enter(page));
    else requestAnimationFrame(() => this.#syncHeight(0));
  };

  #restore = (page: StackPushOptions) => this.#push(page);

  #replace = async (page: StackPushOptions, keep: number) => {
    if (this.#store.pages.at(-1) === page) return;
    this.#cancelAnimate();
    this.#busy = false;
    const animated = page.animated ?? false;
    if (!animated) {
      this.#store({ offset: 0, pages: [...this.#store.pages.slice(0, keep), page] });
      requestAnimationFrame(() => this.#syncHeight(0));
      return;
    }
    this.#store({
      pages: [...this.#store.pages, page],
      offset: this.clientWidth || innerWidth,
    });
    await this.#enter(page);
    const pages = this.#store.pages;
    if (pages.length >= 2 && pages.at(-1) === page) {
      this.#store({ pages: [...pages.slice(0, keep), page] });
    }
  };

  #pop = async (page?: StackPushOptions, keep = this.#store.pages.length - 1, animated?: boolean) => {
    const { pages } = this.#store;
    const top = pages.at(-1);
    if (!top || this.#busy) return;
    if (page && top !== page) return;
    const playAnimation = animated ?? top.animated !== false;
    this.#busy = true;
    const el = playAnimation ? this.#topPageRef.value : undefined;
    if (el) {
      if (keep < pages.length - 1) {
        this.#store({ pages: [...pages.slice(0, keep), top] });
      }
      if (!(await this.#animateOffset(0, el.offsetWidth))) return;
    }
    this.#store({ pages: this.#store.pages.slice(0, keep), offset: 0 });
    if (!el) requestAnimationFrame(() => this.#syncHeight(0));
    this.#busy = false;
  };

  #onPagePan = (page: StackPushOptions, evt: CustomEvent<PanEventDetail>) => {
    if (page !== this.#store.pages.at(-1) || page.gesture === false || this.#busy) return;
    this.#cancelAnimate();
    if (this.#atRoot) {
      this.#rootPan = Math.max(0, this.#rootPan + evt.detail.x);
      return;
    }
    const offset = Math.max(0, this.#store.offset + evt.detail.x);
    if (offset === 0 && this.#store.offset === 0) return;
    this.#store({ offset });
    this.#syncHeight(offset);
  };

  #onPageSwipe = (page: StackPushOptions, evt: CustomEvent<SwipeEventDetail>) => {
    if (page !== this.#store.pages.at(-1) || page.gesture === false || this.#busy) return;
    if (evt.detail.direction === 'right' && evt.detail.speed > 0.5) {
      this.#closeSpeed = evt.detail.speed;
    }
  };

  #onPagePanEnd = async (page: StackPushOptions, el: HTMLElement) => {
    const offset = this.#store.offset;
    const speed = this.#closeSpeed;
    const rootPan = this.#rootPan;
    this.#closeSpeed = 0;
    this.#rootPan = 0;
    if (page !== this.#store.pages.at(-1) || page.gesture === false || this.#busy) return;

    const width = el.offsetWidth;
    if (this.#atRoot) {
      if (rootPan > width * 0.33 || speed) this.rootClose(null);
      return;
    }
    if (offset > width * 0.33 || speed) {
      this.#busy = true;
      if (
        !(await this.#animateOffset(offset, width, {
          duration: this.#duration(width - offset, width, speed),
        }))
      ) {
        return;
      }
      this.#store({ pages: this.#store.pages.slice(0, -1), offset: 0 });
      this.#busy = false;
      if (!this.disableHistory && page.history !== false && history.store.$hasCloseHandle) history.back();
      return;
    }
    if (offset > 0) await this.#animateOffset(offset, 0, { duration: this.#duration(offset, width) });
  };

  @willMount()
  #initUpdateStore = () => {
    const children = [...this.children];
    if (!children.length) return;
    this.push({
      content: html`${children}`,
      history: false,
      animated: false,
      keepAlive: true,
    });
  };

  @mounted()
  #init = () => {
    TapStackElement.instance ??= this;
    this.#syncHeight(0);
    const disconnect = connect(this.#store, this.update);
    return () => {
      disconnect();
      this.#cancelAnimate();
    };
  };

  // The `data-inactive` of non-top pages has been toggled after rendering.
  @effect((i) => [i.#store.pages])
  #notifyActivity = () => activityStore();

  @effect((i) => [i.#store.sheetProgress])
  #watchSheetOffset = () => {
    const { sheetProgress } = this.#store;
    if (!sheetProgress) {
      this.style.scale = '';
      this.style.translate = '';
      this.style.borderRadius = '';
      return;
    }
    this.style.scale = `${1 - sheetProgress * 0.1}`;
    this.style.translate = `0 calc(${sheetProgress} * (10px + var(--safe-area-inset-top, env(safe-area-inset-top, 0px))))`;
    this.style.borderRadius = `calc(var(--screen-corner-radius, 0px) * (1 - ${sheetProgress}) + ${theme.normalRound} * 3 * ${sheetProgress})`;
  };

  @effect((i) => [i.autoHeight, i.maxHeight, i.#store.pages])
  #watchContentHeight = () => {
    if (!this.autoHeight) return;
    let frame = 0;
    const wrappers = [this.#topPageRef.value, this.#store.pages.length > 1 ? this.#belowPageRef.value : null];
    const observer = new MutationObserver((records) => {
      // Ignore the wrapper styles written by measurement and navigation.
      if (records.some(({ type, target }) => type !== 'attributes' || !wrappers.includes(target as HTMLElement))) {
        frame ||= requestAnimationFrame(() => {
          frame = 0;
          this.#pageHeights = new WeakMap();
          this.#syncHeight(this.#store.offset);
        });
      }
    });
    for (const el of wrappers) {
      if (!el) continue;
      const options = { subtree: true, childList: true, characterData: true, attributes: true };
      observer.observe(el, options);
      if (el.firstElementChild?.shadowRoot) observer.observe(el.firstElementChild.shadowRoot, options);
    }
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  };

  @template()
  #content = () => {
    const { pages, offset } = this.#store;
    const width = this.clientWidth || innerWidth;
    const progress = Math.min(1, offset / (width || 1));
    return html`
      ${repeat(
        pages,
        (page) => page,
        (page, index) => {
          const isTop = index === pages.length - 1;
          const isBelowTop = index === pages.length - 2;
          return html`
            <div
              v-if=${index > pages.length - 5 || !!page.keepAlive}
              ${isTop ? this.#topPageRef : isBelowTop ? this.#belowPageRef : undefined}
              class=${classMap({ page: true, top: !!isTop })}
              ?inert=${!isTop}
              ?data-inactive=${!isTop}
              style=${styleMap({
                transform: isTop
                  ? offset > 0
                    ? `translateX(${offset}px)`
                    : undefined
                  : isBelowTop
                    ? `translateX(${-STACK_PARALLAX * width * (1 - progress)}px)`
                    : undefined,
              })}
              @pan=${(evt: CustomEvent<PanEventDetail>) => this.#onPagePan(page, evt)}
              @swipe=${(evt: CustomEvent<SwipeEventDetail>) => this.#onPageSwipe(page, evt)}
              @end=${(evt: Event) => this.#onPagePanEnd(page, evt.currentTarget as HTMLElement)}
            >
              ${page.content}
              <div
                v-if=${isBelowTop}
                class="mask"
                style=${styleMap({ opacity: 0.08 * (1 - progress) })}
              ></div>
            </div>
          `;
        },
      )}
    `;
  };

  get store() {
    return this.#store;
  }

  push(options: StackPushOptions) {
    if (!this.disableHistory && options.history !== false) {
      history.push({
        close: () => this.#pop(options),
        open: () => this.#restore(options),
      });
    }
    this.#push(options);
  }

  replace(options: StackPushOptions, { keep = this.#store.pages.length - 1 }: StackReplaceOptions = {}) {
    const { pages } = this.#store;
    if (!pages.length) {
      this.push(options);
      return;
    }
    const replaceHistory = () => {
      if (!this.disableHistory && options.history !== false) {
        history.replace({
          close: () => this.#pop(options),
          open: () => this.#restore(options),
        });
      }
    };
    // Rewind the entries of the other removed pages in one step; their close handles no longer find a page to pop
    const back = this.disableHistory ? 0 : pages.slice(keep, -1).filter((page) => page.history !== false).length;
    if (back) {
      addEventListener('popstate', replaceHistory, { once: true });
      globalThis.history.go(-back);
    } else {
      replaceHistory();
    }
    this.#replace(options, keep);
  }

  pop(options: StackPopOptions = {}) {
    // Like native navigation, ignored while a page animates; the history entry would otherwise go back without the page
    if (this.#busy) return;
    const { pages } = this.#store;
    if (!pages.length) return;
    if (options.keep === undefined && this.#atRoot) {
      this.rootClose(null);
      return;
    }
    const keep = Math.max(1, options.keep ?? pages.length - 1);
    if (keep >= pages.length) return;
    const back = this.disableHistory ? 0 : pages.slice(keep).filter((page) => page.history !== false).length;
    this.#pop(undefined, keep, options.animated);
    if (back && history.store.$hasCloseHandle) {
      globalThis.history.go(-back);
    }
  }
}

export const Stack = TapStackElement;
