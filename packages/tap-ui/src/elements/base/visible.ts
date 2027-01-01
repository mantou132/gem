import type { Emitter } from '@mantou/gem/lib/decorators';
import { boolattribute, effect, emitter, numattribute, property, state } from '@mantou/gem/lib/decorators';
import { GemElement } from '@mantou/gem/lib/element';
import { addListener } from '@mantou/gem/lib/utils';

export abstract class VisibleBaseElement extends GemElement {
  visible: boolean;
  show: Emitter;
  hide: Emitter;
  fullVisible?: boolean;
  fullShow?: Emitter;
  intersectionRoot?: Element | Document;
  intersectionRootMargin?: string;
  trackVisibility?: boolean;
  delay?: number;
  visibilityObserverDisabled?: boolean;
}

interface ExtendedIntersectionObserverInit extends IntersectionObserverInit {
  trackVisibility?: boolean;
  delay?: number;
}

interface ExtendedIntersectionObserverEntry extends IntersectionObserverEntry {
  isVisible?: boolean;
}

export function visibilityObserver(ele: VisibleBaseElement) {
  let active = true;
  let inViewport = false;
  let fullInViewport = false;
  let nativeTrackVisibility = false;

  const update = () => {
    if (!active) return;
    let visible = !document.hidden && inViewport;
    if (visible && ele.trackVisibility && !nativeTrackVisibility && typeof ele.checkVisibility === 'function') {
      try {
        visible = ele.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
      } catch {
        visible = ele.checkVisibility();
      }
    }
    if (ele.visible !== visible) {
      ele.visible = visible;
      if (visible) {
        ele.show(null);
      } else {
        ele.hide(null);
      }
    }
    const fullVisible = visible && fullInViewport;
    if (!!ele.fullVisible !== fullVisible) {
      ele.fullVisible = fullVisible;
      if (fullVisible) ele.fullShow?.(null);
    }
  };

  const options: ExtendedIntersectionObserverInit = {
    root: ele.intersectionRoot,
    rootMargin: ele.intersectionRootMargin,
    threshold: [Number.EPSILON, 1],
  };
  if (ele.trackVisibility) {
    options.trackVisibility = true;
    options.delay = Math.max(100, ele.delay || 0);
  }

  const io = new IntersectionObserver((entries) => {
    const entry = entries.at(-1) as ExtendedIntersectionObserverEntry;
    const isIntersecting = entry.intersectionRatio >= Number.EPSILON;
    fullInViewport = entry.intersectionRatio >= 1;
    if (ele.trackVisibility && 'isVisible' in entry) {
      nativeTrackVisibility = true;
      inViewport = isIntersecting && Boolean(entry.isVisible);
    } else {
      inViewport = isIntersecting;
    }
    update();
  }, options);

  io.observe(ele);
  const unlisten = addListener(document, 'visibilitychange', update);
  return () => {
    active = false;
    io.disconnect();
    unlisten();
  };
}

export class TapVisibleBaseElement extends GemElement implements VisibleBaseElement {
  @emitter show: Emitter;
  @emitter hide: Emitter;

  @state visible: boolean;

  /**
   * Fired when the element becomes visible and entirely within the viewport,
   * e.g. a page whose enter animation has finished.
   */
  @emitter fullShow: Emitter;
  @state fullVisible: boolean;

  @property intersectionRoot?: Element | Document;
  @property intersectionRootMargin?: string;
  @boolattribute trackVisibility: boolean;
  @numattribute delay: number;

  /** Disable automatic visibility observation, e.g. when a parent uses a shared observer. */
  @boolattribute visibilityObserverDisabled: boolean;

  @effect((i) => [
    i.intersectionRoot,
    i.intersectionRootMargin,
    i.trackVisibility,
    i.delay,
    i.visibilityObserverDisabled,
  ])
  #observer = () => {
    if (!this.visibilityObserverDisabled) return visibilityObserver(this);
  };
}
