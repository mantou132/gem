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
import type { LinkedListItem } from '@mantou/gem/lib/utils';
import { addListener, LinkedList, styleMap } from '@mantou/gem/lib/utils';

import { findScrollContainer } from '../lib/element';
import { blockContainer } from '../lib/styles';
import { once, throttle } from '../lib/timer';
import { TapResizeBaseElement } from './base/resize';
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
export class TapOutsideElement extends TapVisibleBaseElement {}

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

  get #beforeVisible() {
    return this.#beforeItemRef.value?.visible;
  }

  get #afterVisible() {
    return this.#afterItemRef.value?.visible;
  }

  // Prevent grid layout from rendering non-integer rows
  get #appendCount() {
    return this.#itemCountPerScreen - (this.#state.renderList.length % this.#itemColumnCount);
  }

  #state = createState<State>({
    beforeHeight: 0,
    renderList: [],
    afterHeight: 0,
  });

  #itemLinked = new LinkedList<Key>();
  #prevItemLinked = new LinkedList<Key>();
  #keyItemMap = new Map<Key, any>();

  #initState?: PersistentState;
  #needsLayout = false;

  #canRestoreWindow(keys: Key[]) {
    if (!keys.length) return false;
    let node = this.#itemLinked.find(keys[0]);
    for (const key of keys) {
      if (node?.value !== key) return false;
      node = node.next;
    }
    return true;
  }

  @memo((i) => [i.#items, i.infinite])
  #initMap = () => {
    if (!this.infinite) return;

    this.#prevItemLinked = this.#itemLinked;
    this.#itemLinked = new LinkedList();
    this.#keyItemMap = new Map();
    this.#items?.forEach((item) => {
      const key = this.getKey!(item);
      this.#keyItemMap.set(key, item);
      this.#itemLinked.add(key);
    });
  };

  @memo((i) => [i.#items])
  #updateItem = ([items]: any[], oldDeps?: any[]) => {
    if (!this.infinite) return;
    // Restore after the key map is ready, before the initial layout resets the spacers.
    if (!oldDeps && this.#initState) {
      if (this.#canRestoreWindow(this.#initState.renderList)) {
        this.#setState(this.#initState);
        return;
      }
      this.#initState = undefined;
    }
    const oldItems = oldDeps?.at(0);
    // An empty list has no rendering window to preserve.
    const reuseWindow = items?.length && oldItems?.length;
    if (reuseWindow && this.#itemLinked.isSuperLinkOf(this.#prevItemLinked)) {
      // Append in order
      this.#appendItems(items!, oldItems);
    } else if (reuseWindow && this.#prevItemLinked.isSuperLinkOf(this.#itemLinked, true)) {
      // Delete by same order
      this.#removeItems();
    } else {
      // The list has been updated, requiring a reorganization.
      this.#needsLayout = !!oldDeps;
      this.#setState({ beforeHeight: 0, renderList: [], afterHeight: 0 });
      this.#reLayout();
    }
  };

  #removeItems = () => {
    const { beforeHeight, renderList, afterHeight } = this.#state;
    const nextRenderList = renderList.filter((key) => this.#itemLinked.find(key));

    let beforeDelta = 0;
    let afterDelta = 0;
    // Only adjust placeholder height when a rendering window is present, based on window front/back order.
    if (renderList.length) {
      const renderSet = new Set(renderList);
      const firstKey = renderList[0];
      const lastKey = renderList.at(-1);
      let before = true;
      let after = false;
      let count = 0;
      for (let node = this.#prevItemLinked.first; node; node = node.next!) {
        const key = node.value;
        if (key === firstKey) before = false;
        if (!this.#itemLinked.find(key) && !renderSet.has(key)) {
          const height = this.#isLeftItem(count) ? this.#getRowHeight(this.#getElement(key)) : 0;
          if (before) beforeDelta += height;
          else if (after) afterDelta += height;
        }
        if (key === lastKey) after = true;
        count++;
      }
    }

    this.#setState({
      beforeHeight: Math.max(0, beforeHeight - beforeDelta),
      renderList: nextRenderList,
      afterHeight: Math.max(0, afterHeight - afterDelta),
    });

    // After the placeholder shrinks, reduce scrollTop to compensate, maintaining the current rendered list's position within the viewport.
    if (beforeDelta) {
      queueMicrotask(() => {
        this.scrollContainer.scrollBy({
          left: 0,
          top: -beforeDelta,
          behavior: 'instant',
        });
      });
    }

    if (!nextRenderList.length) {
      this.#needsLayout = true;
      this.#reLayout();
    }
  };

  // Re-layout before rendering when switching infinite to use the correct scrollTop
  @memo((i) => [i.infinite])
  #preLayout = (_: boolean[], oldDeps?: boolean[]) => oldDeps && this.infinite && this.#reLayout();

  #log = (...args: any) => {
    this.debug && logger.info(...args);
  };

  #isEnd = (direction: 0 | -1) => {
    const item = this.#items?.at(direction);
    const key = this.#state.renderList.at(direction);
    return (item === undefined && key === undefined) || key === this.getKey!(item);
  };

  #getRowHeight = (ele?: TapListItemElement) => (ele ? ele.borderBoxSize.blockSize : this.#itemHeight) + this.#rowGap;

  #setState = (newState: Partial<State>) => {
    this.#log(newState);
    this.#state(newState);
  };

  #isLeftItem = (count: number) => !(count % this.#itemColumnCount);

  // No rendering content present
  #reLayout = (options: { silent?: boolean; resize?: boolean } = {}) => {
    this.#log('reLayout', options);
    const { beforeHeight, afterHeight, renderList } = this.#state;
    // Initial state
    if (!renderList.length && !beforeHeight && !afterHeight) {
      this.#appendAfter(this.#itemLinked.first);
      return;
    }

    const list: Key[] = [];
    const thisRect = this.getBoundingClientRect();
    const containerRect = this.scrollContainer.getBoundingClientRect();
    // Padding?
    const firstElementY = this === this.scrollContainer ? thisRect.top - this.scrollTop : thisRect.top;
    // Safety margins for upper and lower bounds
    const safeHeight = containerRect.height;

    let beforeHeightSum = 0;
    let renderHeightSum = 0;
    let afterHeightSum = 0;
    let node = this.#itemLinked.first;
    let count = 0;
    let pushed = false;
    while (node) {
      const ele = this.#getElement(node.value);

      // Fix the height of elements that were not displayed, applicable only when heights are the same.
      // Because the before visible event needs to be triggered later.
      if (options.resize) ele.borderBoxSize.blockSize = this.#itemHeight;

      const isLeft = this.#isLeftItem(count);
      const currentItemHeight = this.#getRowHeight(ele);

      const y = firstElementY + beforeHeightSum + renderHeightSum;

      const realY = isLeft ? y + currentItemHeight : y;

      const appendHeight = isLeft ? currentItemHeight : 0;
      if (pushed || realY > containerRect.bottom + safeHeight) {
        pushed = true;
        afterHeightSum += appendHeight;
      } else if (realY > containerRect.top - safeHeight) {
        list.push(node.value);
        renderHeightSum += appendHeight;
      } else {
        beforeHeightSum += appendHeight;
      }
      count++;
      node = node.next;

      // Ensure at least one unrendered item exists to reserve some scrolling space.
      if (!ele.borderBoxSize.blockSize) {
        break;
      }
    }
    this.#setState({ beforeHeight: beforeHeightSum, renderList: list, afterHeight: afterHeightSum });

    if (options.silent) return;

    // When scrolling to the first/last position:
    if (this.#isEnd(0)) {
      this.forward(null);
    }
    if (this.#isEnd(-1)) {
      this.backward(null);
    }
  };

  #getScrollBounds() {
    const container = this.scrollContainer;
    const top =
      container === document.scrollingElement ? 0 : container.getBoundingClientRect().top + container.clientTop;
    return { top, bottom: top + container.clientHeight };
  }

  #getWindowHeight(keys: Key[]) {
    return keys.reduce<number>(
      (height, key, index) => height + (this.#isLeftItem(index) ? this.#getRowHeight(this.#getElement(key)) : 0),
      0,
    );
  }

  #onBeforeItemVisible = () => {
    this.#log('onBeforeItemVisible');

    if (this.#isEnd(0)) {
      this.#setState({ beforeHeight: 0 });
      this.forward(null);
      return;
    }

    // Trim only consecutive rows wholly below the scroll viewport. IntersectionObserver flags may be stale.
    const { renderList, afterHeight } = this.#state;
    const { bottom } = this.#getScrollBounds();
    let len = renderList.length;
    while (len > 0) {
      const ele = this.#getElement(renderList[len - 1]);
      if (!ele.isConnected || ele.getBoundingClientRect().top < bottom) break;
      len--;
    }
    // Keep the entire row if any of its items are still in view.
    const keep = Math.min(renderList.length, Math.ceil(len / this.#itemColumnCount) * this.#itemColumnCount);
    this.#setState({
      renderList: renderList.slice(0, keep),
      afterHeight: afterHeight + this.#getWindowHeight(renderList.slice(keep)),
    });

    const newRenderedFirstKey = this.#state.renderList.at(0);
    if (!newRenderedFirstKey) {
      this.#reLayout();
      return;
    }

    // Show the previous one
    this.#appendBefore(this.#itemLinked.find(newRenderedFirstKey)?.prev);
  };

  #appendBefore = (startNode?: LinkedListItem<Key>) => {
    const appendList: Key[] = [];
    let node = startNode;
    let beforeHeight = 0;
    for (let i = 0; i < this.#appendCount; i++) {
      if (!node) break;
      if (this.#isLeftItem(i)) beforeHeight += this.#getRowHeight(this.#getElement(node.value));
      appendList.unshift(node.value);
      node = node.prev;
    }
    this.#setState({
      renderList: appendList.concat(this.#state.renderList),
      // itemHeight changes and might be negative. Should we adjust it?
      beforeHeight: Math.max(0, this.#state.beforeHeight - beforeHeight),
    });
  };

  #appendItems = (items: any[], oldItems?: any[]) => {
    if (!oldItems) return;
    const oldFirst = oldItems.at(0);
    let beforeHeight = 0;
    if (oldFirst) {
      for (let i = 0; i < items.length; i++) {
        if (this.getKey!(items[i]) === this.getKey!(oldFirst)) break;
        if (this.#isLeftItem(i)) beforeHeight += this.#getRowHeight();
      }
    }
    if (beforeHeight) {
      // Data loading forward (upward) must be a multiple of the number of columns.
      this.#setState({ beforeHeight: this.#state.beforeHeight + beforeHeight });
      // Wait for rendering before scrolling
      queueMicrotask(() => {
        this.scrollContainer.scrollBy({
          left: 0,
          top: beforeHeight,
          behavior: 'instant',
        });
      });
    }
  };

  #onAfterItemVisible = () => {
    this.#log('onAfterItemVisible');

    if (!this.infinite || this.#isEnd(-1)) {
      this.#setState({ afterHeight: 0 });
      this.backward(null);
      return;
    }

    // Trim only consecutive rows wholly above the scroll viewport, never invisible items below it.
    const { renderList, beforeHeight } = this.#state;
    const { top } = this.#getScrollBounds();
    let len = 0;
    for (const key of renderList) {
      const ele = this.#getElement(key);
      if (!ele.isConnected || ele.getBoundingClientRect().bottom > top) break;
      len++;
    }
    // Never round up and remove a partially visible row.
    const trim = len - (len % this.#itemColumnCount);
    this.#setState({
      renderList: renderList.slice(trim),
      beforeHeight: beforeHeight + this.#getWindowHeight(renderList.slice(0, trim)),
    });

    const newRenderedLastKey = this.#state.renderList.at(-1);
    if (!newRenderedLastKey) {
      this.#reLayout();
      return;
    }

    // Show the latter
    this.#appendAfter(this.#itemLinked.find(newRenderedLastKey)?.next);
  };

  #appendAfter = (node?: LinkedListItem<Key>) => {
    const appendList: Key[] = [];
    let afterHeight = 0;
    for (let i = 0; i < this.#appendCount; i++) {
      if (!node) break;
      appendList.push(node.value);
      if (this.#isLeftItem(i)) afterHeight += this.#getRowHeight(this.#getElement(node.value));
      node = node.next;
    }
    this.#setState({
      renderList: this.#state.renderList.concat(appendList),
      afterHeight: Math.max(0, this.#state.afterHeight - afterHeight),
    });
  };

  // Initial rendering might not be fully populated. The initial value `itemCountPerScreen` is usually sufficient to fill the screen.
  // Do not execute repeatedly
  // Delay execution ensures correct reading of afterVisible
  #initCheckOnce = once((silent: boolean) => setTimeout(() => this.#afterVisible && this.#reLayout({ silent }), 60));

  // Do we need a user-provided function when calculating heights of elements that haven't been rendered, especially when item heights are inconsistent?
  #itemHeight = 0;
  #itemColumnCount = 1;
  #rowGap = 0;
  #columnGap = 0;
  // Will trigger two backward events if the length of user's initial items is the same. Caused by user configuration?
  #itemCountPerScreen = 19;
  // First render
  #initLayout = (ele: TapListItemElement) => {
    this.#initCheckOnce(this.items!.length > this.#itemCountPerScreen);

    const style = getComputedStyle(this.#listRef.value!);
    const thisGrid = getComputedStyle(this);
    this.#rowGap = parseFloat(style.rowGap) || parseFloat(thisGrid.rowGap) || 0;
    this.#columnGap = parseFloat(style.columnGap) || parseFloat(thisGrid.columnGap) || 0;

    this.#itemColumnCount = Math.round(this.clientWidth / (ele.borderBoxSize.inlineSize + this.#columnGap));
    this.#itemHeight = ele.borderBoxSize.blockSize;
    this.#itemCountPerScreen =
      Math.ceil(this.scrollContainer.clientHeight / this.#getRowHeight(ele)) * this.#itemColumnCount;
  };

  #onItemResizeInit = throttle(this.#initLayout, 1000, { leading: true });

  #onItemResize = ({ target }: CustomEvent) => {
    const ele = target as TapListItemElement;
    if (!ele.borderBoxSize.blockSize) return;
    this.#onItemResizeInit(ele);

    // Viewport width changes causing resize. Using `itemHeight` prevents re-triggering during scrolling.
    // Chrome has precision issues
    if (this.#itemHeight && Math.abs(this.#itemHeight - ele.borderBoxSize.blockSize) > 1) {
      this.#reLayoutByResize(ele);
    }
  };

  #reLayoutByResize = throttle((ele: TapListItemElement) => {
    this.#initLayout(ele);
    this.#reLayout({ resize: true });
  }, 200);

  #keyElementMap = new Map<any, TapListItemElement>();
  #getElement = (key: Key) => {
    if (!this.#keyElementMap.has(key)) {
      const ele = new TapListItemElement();
      ele.setAttribute('part', TapListElement.item);
      ele.addEventListener('resize', this.#onItemResize);
      ele.addEventListener('show', () => this.itemshow(this.#keyItemMap.get(key)));
      ele.intersectionRoot = this.scrollContainer;
      // Assign initial value for unrendered computed height
      ele.borderBoxSize.blockSize = this.#itemHeight;
      this.#keyElementMap.set(key, ele);
    }
    const ele = this.#keyElementMap.get(key)!;
    ele.item = this.#keyItemMap.get(key);
    ele.key = this.key;
    ele.renderItem = this.renderItem;
    return ele;
  };

  #reCheck = () => {
    if (this.#beforeVisible) this.#onBeforeItemVisible();
    if (this.#afterVisible) this.#onAfterItemVisible();
  };

  // Used to ensure rendering content, but should not be executed too frequently
  #onScroll = throttle(
    () => {
      const { renderList } = this.#state;
      if (renderList.length && renderList.every((key) => !this.#getElement(key).visible)) {
        this.#reLayout();
      } else {
        // Prevent displaying only half the screen
        this.#reCheck();
      }
    },
    110,
    { maxWait: 120 },
  );

  @mounted()
  #init = () => {
    this.scrollContainer = findScrollContainer(this) || document.documentElement;
    if (this.#initState) this.scrollContainer.scrollTo(0, this.#initState.scrollTop);
  };

  @effect()
  #listener = () => {
    if (!this.infinite) return;
    return addListener(this.scrollContainer, 'scroll', this.#onScroll);
  };

  // Already waiting for new value to be checked
  @effect((i) => [i.#items])
  #check = () => {
    if (!this.infinite) return;
    // A rebuilt window needs fresh geometry, not visibility flags from the previous items.
    if (this.#needsLayout) {
      this.#needsLayout = false;
      this.#reLayout();
    } else {
      this.#reCheck();
    }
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
        @show=${this.#onBeforeItemVisible}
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
        @show=${this.#onAfterItemVisible}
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

  @effect((i) => [i.intersectionRoot])
  #observer1 = () => visibilityObserver(this);

  render = () => {
    if (this.item === undefined) return html``;
    return this.renderItem ? this.renderItem(this.item) : this.item;
  };
}
