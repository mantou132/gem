import type { Emitter } from '@mantou/gem/lib/decorators';
import { effect, emitter, property } from '@mantou/gem/lib/decorators';
import { GemElement } from '@mantou/gem/lib/element';

import { throttle } from '../../lib/timer';

export type ResizeDetail = {
  contentRect: TapResizeBaseElement['contentRect'];
  borderBoxSize: TapResizeBaseElement['borderBoxSize'];
};

export function resizeObserver(ele: TapResizeBaseElement) {
  const { resizeThrottle = true, resizeBox } = ele;
  const callback = (entryList: ResizeObserverEntry[]) => {
    entryList.forEach((entry) => {
      const oldDetail = { contentRect: ele.contentRect, borderBoxSize: ele.borderBoxSize };
      const { x, y, width, height } = entry.contentRect;
      // Supports only one
      // https://developer.mozilla.org/en-US/docs/Web/API/ResizeObserverEntry/borderBoxSize
      const { blockSize, inlineSize } = entry.borderBoxSize[0];
      ele.contentRect = { x, y, width, height };
      ele.borderBoxSize = { blockSize, inlineSize };
      ele.update();
      ele.resize(oldDetail);
    });
  };
  const throttleCallback = resizeThrottle ? throttle(callback, 300, { leading: true }) : callback;
  const ro = new ResizeObserver(throttleCallback);
  ro.observe(ele, { box: resizeBox });
  return () => ro.disconnect();
}

export class TapResizeBaseElement extends GemElement {
  @emitter resize: Emitter<ResizeDetail>;
  @property resizeThrottle?: boolean;
  /**Box that triggers resize, `content-box` by default */
  @property resizeBox?: ResizeObserverBoxOptions;

  @effect((i) => [i.resizeThrottle, i.resizeBox])
  #observer = () => resizeObserver(this);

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
