import type { Emitter } from '@mantou/gem/lib/decorators';
import { boolattribute, effect, emitter, property } from '@mantou/gem/lib/decorators';
import { GemElement } from '@mantou/gem/lib/element';

import { throttle } from '../../lib/timer';

export type ResizeDetail = {
  contentRect: TapResizeBaseElement['contentRect'];
  borderBoxSize: TapResizeBaseElement['borderBoxSize'];
};

export function updateResizeEntry(ele: TapResizeBaseElement, entry: ResizeObserverEntry) {
  const oldDetail = { contentRect: ele.contentRect, borderBoxSize: ele.borderBoxSize };
  const { x, y, width, height } = entry.contentRect;
  const { blockSize, inlineSize } = entry.borderBoxSize[0];
  ele.contentRect = { x, y, width, height };
  ele.borderBoxSize = { blockSize, inlineSize };
  ele.update();
  ele.resize(oldDetail);
}

export function resizeObserver(ele: TapResizeBaseElement) {
  const { resizeThrottle = true, resizeBox } = ele;
  let active = true;
  const callback = (entryList: ResizeObserverEntry[]) => {
    if (!active) return;
    entryList.forEach((entry) => {
      updateResizeEntry(ele, entry);
    });
  };
  const throttleCallback = resizeThrottle ? throttle(callback, 300, { leading: true }) : callback;
  const ro = new ResizeObserver(throttleCallback);
  ro.observe(ele, { box: resizeBox });
  return () => {
    active = false;
    ro.disconnect();
  };
}

export class TapResizeBaseElement extends GemElement {
  @emitter resize: Emitter<ResizeDetail>;
  @property resizeThrottle?: boolean;
  /**Box that triggers resize, `content-box` by default */
  @property resizeBox?: ResizeObserverBoxOptions;

  /** Disable automatic resize observation, e.g. when a parent uses a shared observer. */
  @boolattribute resizeObserverDisabled: boolean;

  @effect((i) => [i.resizeThrottle, i.resizeBox, i.resizeObserverDisabled])
  #observer = () => {
    if (!this.resizeObserverDisabled) return resizeObserver(this);
  };

  borderBoxSize = {
    blockSize: 0,
    inlineSize: 0,
  };

  contentRect = {
    x: 0,
    y: 0,
    height: 0,
    width: 0,
  };
}
