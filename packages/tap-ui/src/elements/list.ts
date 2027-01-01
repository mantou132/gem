import { logger } from '@mantou/gem/helper/logger';
import type { Emitter } from '@mantou/gem/lib/decorators';
import {
  adoptedStyle,
  aria,
  boolattribute,
  customElement,
  effect,
  emitter,
  light,
  memo,
  mounted,
  part,
  property,
  shadow,
  slot,
  state,
} from '@mantou/gem/lib/decorators';
import type { TemplateResult } from '@mantou/gem/lib/element';
import { createRef, createState, css, GemElement, html } from '@mantou/gem/lib/element';
import { addListener, styleMap } from '@mantou/gem/lib/utils';

import { findScrollContainer } from '../lib/element';
import { blockContainer } from '../lib/styles';
import { VirtualRows } from '../lib/virtual-rows';
import { TapResizeBaseElement, updateResizeEntry } from './base/resize';
import type { VisibleBaseElement } from './base/visible';
import { TapVisibleBaseElement, visibilityObserver } from './base/visible';

type Key = string | number;

type State = {
  beforeHeight: number;
  renderList: Key[];
  afterHeight: number;
};

export type PersistentState = State & {
  scrollTop: number;
};

@customElement('tap-list-outside')
@adoptedStyle(blockContainer)
export class TapOutsideElement extends TapVisibleBaseElement {
  /** @internal */
  @property managed = false;

  protected get observeOwnVisibility() {
    return !this.managed;
  }
}

const styles = css`
  :host([infinite]),
  * {
    overflow-anchor: none;
  }
  .list {
    display: contents;
  }
  tap-list-outside,
  .placeholder,
  ::slotted(*) {
    grid-column: 1/-1;
  }
`;

@customElement('tap-list')
@adoptedStyle(styles)
@adoptedStyle(blockContainer)
@shadow()
@aria({ role: 'list' })
export class TapListElement extends GemElement {
  @part static list: string;
  @part static item: string;
  @part static beforeOutside: string;
  @part static afterOutside: string;

  @slot static before: string;
  @slot static after: string;

  /**@deprecated */
  @property data?: any[];
  @property items?: any[];
  @emitter backward: Emitter; // Triggered when scrolling to the end
  @property key?: any; // Besides items, another way to update is provided.
  @property renderItem?: (item: any) => TemplateResult;
  @boolattribute debug: boolean;

  /**enable infinite scroll, virtualization render */
  @boolattribute infinite: boolean;
  /**If infinite scrolling is enabled, this method must be provided */
  @property getKey?: (item: any) => Key;
  // Switch container?
  @property scrollContainer = document.documentElement;
  /**only infinite */
  @emitter forward: Emitter;
  /**only infinite */
  @emitter itemshow: Emitter<any>;

  #beforeItemRef = createRef<TapOutsideElement>();
  #afterItemRef = createRef<TapOutsideElement>();
  #listRef = createRef<HTMLDivElement>();

  get #items() {
    return this.items || this.data;
  }

  #state = createState<State>({ beforeHeight: 0, renderList: [], afterHeight: 0 });
  #keys: Key[] = [];
  #keyIndex = new Map<Key, number>();
  #measurements = new Map<Key, number>();
  #elements = new Map<Key, TapListItemElement>();
  #elementKeys = new WeakMap<TapListItemElement, Key>();
  #observed = new Set<TapListItemElement>();
  #visibleRatios = new Map<TapListItemElement, number>();
  #resizeObserver?: ResizeObserver;
  #intersectionObserver?: IntersectionObserver;
  #frame = 0;
  #columns = 1;
  #gap = 0;
  #estimate = 40;
  #width = 0;
  #leadingOffset = 0;
  #layoutDirty = true;
  #rows = new VirtualRows(0, 40);
  #initState?: PersistentState;
  #initialized = false;
  #pendingScroll?: number;
  #anchor?: { key: Key; offset: number };
  #pendingMeasurements = new Map<Key, number>();
  #startReached = false;
  #endReached = false;

  #setWindow(
    start: number,
    end: number,
    beforeHeight = this.#rows.offset(start),
    afterHeight = this.#rows.size - this.#rows.offset(end),
  ) {
    const renderList = this.#keys.slice(start * this.#columns, end * this.#columns);
    const old = this.#state.renderList;
    if (
      beforeHeight === this.#state.beforeHeight &&
      afterHeight === this.#state.afterHeight &&
      old.length === renderList.length &&
      old.every((key, i) => key === renderList[i])
    )
      return;
    this.debug && logger.info({ beforeHeight, renderList, afterHeight });
    this.#state({ beforeHeight, renderList, afterHeight });
  }

  #rowHeight(row: number) {
    let height = 0;
    for (let i = row * this.#columns; i < Math.min((row + 1) * this.#columns, this.#keys.length); i++) {
      height = Math.max(height, this.#measurements.get(this.#keys[i]) ?? this.#estimate);
    }
    return Math.max(1, height) + this.#gap;
  }

  #rebuildRows() {
    this.#rows = new VirtualRows(Math.ceil(this.#keys.length / this.#columns), this.#estimate + this.#gap);
    const measuredRows = new Set<number>();
    for (const key of this.#measurements.keys()) {
      const index = this.#keyIndex.get(key);
      if (index !== undefined) measuredRows.add(Math.floor(index / this.#columns));
    }
    for (const row of measuredRows) this.#rows.set(row, this.#rowHeight(row));
  }

  #rowFor(key: Key) {
    return Math.floor(this.#keyIndex.get(key)! / this.#columns);
  }

  @memo((i) => [i.#items, i.infinite, i.getKey])
  #updateItems = () => {
    if (!this.infinite) {
      this.#initialized = false;
      this.#keys = [];
      this.#keyIndex.clear();
      this.#measurements.clear();
      this.#elements.clear();
      this.#pendingMeasurements.clear();
      this.#rows = new VirtualRows(0, this.#estimate + this.#gap);
      this.#setWindow(0, 0);
      return;
    }
    const previous = this.#keys;
    const previousIndex = this.#keyIndex;
    const keys = (this.#items || []).map((item) => this.getKey!(item));
    this.#keys = keys;
    this.#keyIndex = new Map(keys.map((key, i) => [key, i]));
    for (const key of this.#measurements.keys()) if (!this.#keyIndex.has(key)) this.#measurements.delete(key);
    this.#pendingMeasurements.clear();
    this.#startReached = this.#endReached = false;

    // Appends, prepends and deletions preserve a visible key; unrelated
    // replacements (including filters) keep the physical scroll position.
    const anchor = this.#anchor;
    const first = this.#keyIndex.get(previous[0]);
    const insertedAtEnds = first !== undefined && previous.every((key, i) => keys[first + i] === key);
    let prev = -1;
    const deletedInOrder = keys.every((key) => {
      const index = previousIndex.get(key);
      if (index === undefined || index <= prev) return false;
      prev = index;
      return true;
    });
    const preserveAnchor =
      anchor && (this.#lastTop ?? -1) >= 0 && this.#keyIndex.has(anchor.key) && (insertedAtEnds || deletedInOrder);
    this.#rebuildRows();
    this.#layoutDirty = true;
    if (!keys.length) {
      this.#anchor = undefined;
      this.#pendingScroll = undefined;
      this.#setWindow(0, 0);
      return;
    }
    const saved = !this.#initialized ? this.#initState : undefined;
    this.#initialized = true;
    this.#initState = undefined;
    if (saved?.renderList.length) {
      const start = this.#keyIndex.get(saved.renderList[0]);
      if (start !== undefined && saved.renderList.every((key, i) => keys[start + i] === key)) {
        // The public snapshot predates the current measurements. Restore the
        // exact window first, then reconcile measured row sizes in the next frame.
        if (start && saved.beforeHeight) {
          this.#estimate = Math.max(1, saved.beforeHeight / Math.ceil(start / this.#columns) - this.#gap);
          this.#rebuildRows();
        }
        this.#state({ beforeHeight: saved.beforeHeight, renderList: saved.renderList, afterHeight: saved.afterHeight });
        this.#pendingScroll = saved.scrollTop;
        return;
      }
    }
    if (preserveAnchor) {
      const row = this.#rowFor(anchor.key);
      const top = this.#rows.offset(row) + anchor.offset;
      const height = this.scrollContainer.clientHeight;
      const range = this.#rows.window(top, height || this.#estimate * 6);
      this.#setWindow(range.start, range.end);
      // Apply the compensation only once the new spacers are in the DOM.
      this.#pendingScroll = this.scrollContainer.scrollTop + top - (this.#lastTop ?? 0);
      return;
    }
    this.#anchor = undefined;
    const top = previous.length ? (this.#lastTop ?? 0) : 0;
    const height = this.scrollContainer.clientHeight || this.#estimate * 6;
    const range = this.#rows.window(top, height);
    // Start with enough items to discover the CSS grid tracks.
    const end = this.#width ? range.end : Math.max(range.end, range.start + 19);
    this.#setWindow(range.start, Math.min(this.#rows.count, end));
  };

  #lastTop?: number;

  #schedule = () => {
    if (!this.infinite || this.#frame) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.#sync();
    });
  };

  #onBeforeVisible = () => this.#schedule();
  #onAfterVisible = () => {
    if (this.infinite) this.#schedule();
    else this.backward(null);
  };

  #readLayout() {
    const list = this.#listRef.value!;
    const style = getComputedStyle(list);
    const hostStyle = getComputedStyle(this);
    const grid = style.display === 'grid' || style.display === 'inline-grid' ? style : hostStyle;
    // The resolved CSS grid tracks are used instead of guessing columns from
    // a card width (which fails for unequal track widths).
    const tracks = grid.gridTemplateColumns
      .replace(/\[[^\]]*\]/g, '')
      .trim()
      .split(/\s+/);
    const columns =
      grid.gridTemplateColumns === 'none' ? 1 : Math.max(1, tracks.filter((track) => parseFloat(track) > 0).length);
    const gap = parseFloat(grid.rowGap) || 0;
    const width = this.clientWidth;
    const changed = this.#columns !== columns || this.#gap !== gap || this.#width !== width;
    if (this.#width && (this.#width !== width || this.#columns !== columns)) this.#measurements.clear();
    this.#columns = columns;
    this.#gap = gap;
    this.#width = width;
    const beforeBottom = this.#beforeItemRef.value!.getBoundingClientRect().bottom;
    const firstRow = this.#state.renderList.slice(0, columns);
    const tops = firstRow
      .map((key) => this.#elements.get(key)?.getBoundingClientRect().top)
      .filter((top) => top !== undefined);
    this.#leadingOffset = tops.length ? Math.min(...tops) - beforeBottom : 0;
    return changed;
  }

  #sync() {
    if (!this.isConnected || !this.infinite || !this.#beforeItemRef.value || !this.#listRef.value) return;
    const root = this.scrollContainer;
    const rootTop = root === document.scrollingElement ? 0 : root.getBoundingClientRect().top + root.clientTop;
    const height = root.clientHeight;
    // The spacer marks the list origin even when the list is nested in a
    // scrolling page or preceded by a slot. Leading grid gaps are measured
    // with layout, not by reading each item on every scroll.
    const origin = this.#beforeItemRef.value.getBoundingClientRect().top + this.#leadingOffset;
    let top = rootTop - origin;
    const anchor = this.#keys.length
      ? {
          key: this.#keys[this.#rows.rowAt(top) * this.#columns],
          offset: top - this.#rows.offset(this.#rows.rowAt(top)),
        }
      : undefined;
    const oldColumns = this.#columns;
    let rebuild = false;
    if (this.#layoutDirty) {
      this.#layoutDirty = false;
      const previousOffset = this.#leadingOffset;
      rebuild = this.#readLayout();
      top -= this.#leadingOffset - previousOffset;
    }
    const measuredRows = new Set<number>();
    let firstMeasure = !this.#measurements.size;
    for (const [key, size] of this.#pendingMeasurements) {
      if (!this.#keyIndex.has(key) || !size) continue;
      if (firstMeasure) {
        this.#estimate = size;
        firstMeasure = false;
        rebuild = true;
      }
      this.#measurements.set(key, size);
      measuredRows.add(this.#rowFor(key));
    }
    this.#pendingMeasurements.clear();
    if (rebuild) this.#rebuildRows();
    else for (const row of measuredRows) this.#rows.set(row, this.#rowHeight(row));

    let adjustment = 0;
    if (anchor && this.#keyIndex.has(anchor.key) && top >= 0 && (rebuild || measuredRows.size)) {
      const nextTop = this.#rows.offset(this.#rowFor(anchor.key)) + anchor.offset;
      adjustment = nextTop - top;
      top = nextTop;
    }
    this.#lastTop = top;
    this.#anchor = this.#keys.length
      ? {
          key: this.#keys[this.#rows.rowAt(top) * this.#columns],
          offset: top - this.#rows.offset(this.#rows.rowAt(top)),
        }
      : undefined;
    const range = this.#rows.window(top, height || this.#estimate * 6);
    this.#setWindow(range.start, range.end, range.beforeHeight, range.afterHeight);
    if (adjustment) queueMicrotask(() => root.scrollBy({ top: adjustment, behavior: 'instant' }));
    if (oldColumns !== this.#columns) this.#schedule();

    // Infinite loading is a separate concern from rendering the window.
    const before = this.#keys.length > 0 && top + height >= 0 && top <= 1;
    const after = top + height >= this.#rows.size - this.#gap;
    if (before && !this.#startReached) this.forward(null);
    if (after && !this.#endReached) this.backward(null);
    this.#startReached = before;
    this.#endReached = after;
  }

  #getElement(key: Key) {
    let ele = this.#elements.get(key);
    if (!ele) {
      ele = new TapListItemElement();
      ele.managed = true;
      ele.setAttribute('part', TapListElement.item);
      ele.intersectionRoot = this.scrollContainer;
      this.#elements.set(key, ele);
      this.#elementKeys.set(ele, key);
    }
    ele.item = this.#items?.[this.#keyIndex.get(key)!];
    ele.key = this.key;
    ele.renderItem = this.renderItem;
    return ele;
  }

  #updateVisibility(ele: TapListItemElement, ratio: number) {
    const visible = !document.hidden && ratio > 0;
    if (ele.visible !== visible) {
      ele.visible = visible;
      if (visible) {
        ele.show(null);
        this.itemshow(ele.item);
      } else ele.hide(null);
    }
    ele.fullVisible = visible && ratio >= 1;
  }

  @mounted()
  #init = () => {
    this.scrollContainer = findScrollContainer(this) || document.documentElement;
  };

  @effect((i) => [i.infinite, i.scrollContainer])
  #observe = () => {
    if (!this.infinite) return;
    const root = this.scrollContainer;
    const containerWidths = new Map<Element, number>();
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target instanceof TapListItemElement) {
          const ele = entry.target;
          const key = this.#elementKeys.get(ele);
          if (key === undefined || this.#elements.get(key) !== ele) continue;
          const previousWidth = ele.borderBoxSize.inlineSize;
          updateResizeEntry(ele, entry);
          if (previousWidth && previousWidth !== ele.borderBoxSize.inlineSize) this.#layoutDirty = true;
          this.#pendingMeasurements.set(key, ele.borderBoxSize.blockSize);
        } else {
          const width = entry.borderBoxSize[0].inlineSize;
          if (containerWidths.get(entry.target) !== width) this.#layoutDirty = true;
          containerWidths.set(entry.target, width);
        }
      }
      this.#schedule();
    });
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target instanceof TapOutsideElement) {
            const ele = entry.target;
            const visible = !document.hidden && entry.intersectionRatio > 0;
            if (ele.visible !== visible) {
              ele.visible = visible;
              if (visible) ele.show(null);
              else ele.hide(null);
            }
            ele.fullVisible = visible && entry.intersectionRatio >= 1;
            this.#schedule();
            continue;
          }
          const ele = entry.target as TapListItemElement;
          const key = this.#elementKeys.get(ele);
          if (key === undefined || this.#elements.get(key) !== ele) continue;
          this.#visibleRatios.set(ele, entry.intersectionRatio);
          this.#updateVisibility(ele, entry.intersectionRatio);
        }
      },
      { root: root === document.scrollingElement ? null : root, threshold: [Number.EPSILON, 1] },
    );
    this.#resizeObserver = ro;
    this.#intersectionObserver = io;
    if (this.#beforeItemRef.value) io.observe(this.#beforeItemRef.value);
    if (this.#afterItemRef.value) io.observe(this.#afterItemRef.value);
    ro.observe(this);
    if (root !== this) ro.observe(root);
    const unlistenVisibility = addListener(document, 'visibilitychange', () => {
      for (const [ele, ratio] of this.#visibleRatios) this.#updateVisibility(ele, ratio);
    });
    const unlisten = addListener(root === document.scrollingElement ? document : root, 'scroll', this.#schedule);
    this.#observed.clear();
    this.#observeWindow();
    this.#schedule();
    return () => {
      unlisten();
      unlistenVisibility();
      ro.disconnect();
      io.disconnect();
      this.#observed.clear();
      this.#visibleRatios.clear();
      this.#resizeObserver = undefined;
      this.#intersectionObserver = undefined;
      cancelAnimationFrame(this.#frame);
      this.#frame = 0;
    };
  };

  #observeWindow() {
    const next = new Set<TapListItemElement>();
    for (const key of this.#state.renderList) {
      const ele = this.#elements.get(key);
      if (!ele) continue;
      next.add(ele);
      if (!this.#observed.has(ele)) {
        this.#resizeObserver?.observe(ele, { box: 'border-box' });
        this.#intersectionObserver?.observe(ele);
      }
    }
    for (const ele of this.#observed) {
      if (next.has(ele)) continue;
      this.#resizeObserver?.unobserve(ele);
      this.#intersectionObserver?.unobserve(ele);
      this.#visibleRatios.delete(ele);
    }
    for (const [key, ele] of this.#elements) if (!next.has(ele)) this.#elements.delete(key);
    this.#observed = next;
  }

  @effect((i) => [i.#state.renderList, i.#items, i.infinite])
  #windowChanged = () => {
    if (!this.infinite) return;
    if (this.#pendingScroll !== undefined) {
      this.scrollContainer.scrollTop = this.#pendingScroll;
      this.#pendingScroll = undefined;
    }
    this.#observeWindow();
    this.#schedule();
  };

  render = () => {
    const { beforeHeight, afterHeight, renderList } = this.#state;
    return html`
      <slot name=${TapListElement.before}></slot>
      <tap-list-outside
        ${this.#beforeItemRef}
        v-if=${this.infinite}
        part=${TapListElement.beforeOutside}
        .intersectionRoot=${this.scrollContainer}
        .managed=${this.infinite}
        @show=${this.#onBeforeVisible}
        style=${styleMap({ height: `${beforeHeight}px` })}
      ></tap-list-outside>
      <div ${this.#listRef} class="list" part=${TapListElement.list}>
        ${
          this.infinite
            ? renderList.map((key) => this.#getElement(key))
            : this.#items?.map(
                (item) => html`
                <tap-list-item
                  part=${TapListElement.item}
                  .item=${item}
                  .key=${this.key}
                  .renderItem=${this.renderItem}
                ></tap-list-item>
              `,
              )
        }
      </div>
      <tap-list-outside
        ${this.#afterItemRef}
        part=${TapListElement.afterOutside}
        .intersectionRoot=${this.scrollContainer}
        .managed=${this.infinite}
        @show=${this.#onAfterVisible}
        style=${styleMap({ height: `${afterHeight}px` })}
      >
      </tap-list-outside>
      <slot name=${TapListElement.after}>
        <!-- Avoid missing "tap-list-outside" when infinite scrolling, e.g.: tap-list docs -->
        <div class="placeholder" style="height: 1px"></div>
      </slot>
    `;
  };

  /**Setter: initState */
  set persistentState(initState: PersistentState | undefined) {
    this.#initState = initState;
  }

  /**Getter */
  get persistentState(): PersistentState {
    return {
      ...this.#state,
      scrollTop: this.scrollContainer.scrollTop,
    };
  }
}

@customElement('tap-list-item')
@adoptedStyle(blockContainer)
@aria({ role: 'listitem' })
// Chrome bug: https://x.com/594mantou/status/1944406907319661026
@light({ penetrable: true })
export class TapListItemElement extends TapResizeBaseElement implements VisibleBaseElement {
  @emitter show: Emitter;
  @emitter hide: Emitter;

  @state visible: boolean;
  @state fullVisible: boolean;
  @property intersectionRoot?: Element | Document;
  @property intersectionRootMargin?: string;

  @property item?: any;
  @property renderItem?: (item: any) => TemplateResult;
  @property key?: any; // Provide an alternative way to update

  /** @internal A virtual list owns one pair of observers for its rendered window. */
  managed = false;

  protected get observeOwnResize() {
    return !this.managed;
  }

  @effect((i) => [i.intersectionRoot])
  #observer1 = () => {
    if (!this.managed) return visibilityObserver(this);
  };

  render = () => {
    if (this.item === undefined) return html``;
    return this.renderItem ? this.renderItem(this.item) : this.item;
  };
}
