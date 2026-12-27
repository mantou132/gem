import type { Emitter } from '@mantou/gem/lib/decorators';
import {
  adoptedStyle,
  customElement,
  effect,
  emitter,
  mounted,
  part,
  property,
  shadow,
  slot,
  state,
} from '@mantou/gem/lib/decorators';
import { createRef, createState, css, GemElement, html, type TemplateResult } from '@mantou/gem/lib/element';
import { addListener, classMap, exportPartsMap, styleMap } from '@mantou/gem/lib/utils';

import { longPress } from '../lib/directives';
import { clamp } from '../lib/number';
import { theme, themeStore } from '../lib/theme';
import { TapOptionsElement } from './options';

const DURATION = 300;
const DURATION_CLOSE = 200;
const LIFT_SCALE = 1.03;
/** Spacing between preview and menu */
const GAP = 8;

const style = css`
  :host(:not([hidden])) {
    display: block;
  }
  .content {
    transform-origin: center;
    /* Reserve long presses for the menu by disabling the iOS callout and text selection. */
    -webkit-touch-callout: none;
    user-select: none;
    -webkit-user-select: none;
  }
  /* Both popovers use the top layer to escape ancestor stacking contexts, transforms, and overflow clipping. */
  :is(.content.lifted, .layer) {
    margin: 0;
    padding: 0;
    border: 0;
    overflow: visible;
    background: none;
    color: inherit;
  }
  .content.lifted {
    inset: auto;
  }
  .layer {
    inset: 0;
    width: auto;
    height: auto;
    max-width: none;
    max-height: none;
  }
  .mask {
    position: absolute;
    inset: 0;
    background-color: rgba(0, 0, 0, ${theme.maskAlpha});
    backdrop-filter: blur(16px);
    touch-action: none;
  }
  .body {
    position: absolute;
    inset: 0;
    box-sizing: border-box;
    padding: 12px;
    padding-block-start: calc(12px + var(--safe-area-inset-top, env(safe-area-inset-top, 0px)));
    padding-block-end: calc(12px + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)));
    pointer-events: none;
    > * {
      pointer-events: auto;
    }
  }
  .preview {
    position: absolute;
    box-sizing: border-box;
    overflow: auto;
    transform-origin: center;
    border-radius: calc(${theme.normalRound} * 3);
    background: ${theme.backgroundColor};
  }
  .menu {
    position: absolute;
    width: 15em;
    font-size: 1em;
    border-radius: calc(${theme.normalRound} * 3);
    box-shadow: 0 7px 14px rgba(0, 0, 0, calc(${theme.maskAlpha} - 0.1));
  }
`;

export interface CalloutItem {
  label: string | TemplateResult;
  icon?: string | DocumentFragment | Element;
  danger?: boolean;
  disabled?: boolean;
  handle?: () => void;
}

export interface CalloutOptions {
  /** The preview expands from the element the user pressed. */
  target: Element;
  preview: TemplateResult;
  menu: CalloutItem[];
}

/** Coordinates relative to `.body`, i.e., the viewport */
type Layout = {
  top: number;
  left: number;
  width: number;
  height: number;
  scale: number;
  menuTop: number;
  menuLeft: number;
  alignStart: boolean;
};

/**
 * Lift the content on long press and display a menu below it.
 *
 * Use `Callout.open` to show a preview and menu at the pressed element.
 */
@customElement('tap-callout')
@adoptedStyle(style)
@shadow()
export class TapCalloutElement extends GemElement {
  @slot static unnamed: string;
  @part static preview: string;
  @part static menu: string;
  @part static menuItem: string;
  @part static menuSeparator: string;

  @property menu?: CalloutItem[];

  @state open: boolean;

  /** Triggered when long-pressed and floating menu appears, can be used for vibration feedback. */
  @emitter show: Emitter;

  static open({ target, preview, menu }: CalloutOptions) {
    const callout = new TapCalloutElement();
    callout.#target = target;
    callout.#preview = preview;
    callout.menu = menu;
    document.body.append(callout);
    return new Promise<void>((resolve) => (callout.#onClosed = resolve));
  }

  #target?: Element;
  #preview?: TemplateResult;
  #onClosed?: () => void;
  #contentRef = createRef<HTMLElement>();
  #layerRef = createRef<HTMLElement>();
  #maskRef = createRef<HTMLElement>();
  #bodyRef = createRef<HTMLElement>();
  #previewRef = createRef<HTMLElement>();
  #menuRef = createRef<HTMLElement>();
  #state = createState({
    rect: new DOMRect(),
    lifted: false,
    layout: undefined as Layout | undefined,
  });
  #closing = false;

  #lift = () => {
    if (this.open || !this.menu?.length) return;
    const content = this.#contentRef.value!;
    const rect = content.getBoundingClientRect();
    this.open = true;
    this.show();
    // Later-opened ones appear on top.
    this.#layerRef.value!.showPopover();
    content.popover = 'manual';
    content.showPopover();
    this.#state({ rect, lifted: true, layout: undefined });
  };

  #close = async () => {
    if (!this.open || this.#closing) return;
    this.#closing = true;
    const animations = this.#animate(true);
    await Promise.all(animations.map((animation) => animation.finished));
    if (this.#preview) {
      this.remove();
      this.#onClosed?.();
      return;
    }
    const content = this.#contentRef.value!;
    content.hidePopover();
    content.popover = null;
    this.#layerRef.value!.hidePopover();
    this.open = false;
    this.#state({ lifted: false, layout: undefined });
    animations.forEach((animation) => animation.cancel());
    this.#closing = false;
  };

  // Executed synchronously on click. Clipboard and similar operations require user activation to take effect. Also starts closing.
  #onSelect = ({ handle }: CalloutItem) => {
    handle?.();
    this.#close();
  };

  /** Float content or preview centered on long-press element. Adjust position or scale if overflow. Menu appears below. */
  #calcLayout = (): Layout => {
    const { rect, lifted } = this.#state;
    const body = this.#bodyRef.value!;
    const menu = this.#menuRef.value!;
    const bodyRect = body.getBoundingClientRect();
    const bodyStyle = getComputedStyle(body);
    const boxTop = parseFloat(bodyStyle.paddingBlockStart);
    const boxBottom = bodyRect.height - parseFloat(bodyStyle.paddingBlockEnd);
    const boxLeft = parseFloat(bodyStyle.paddingInlineStart);
    const boxRight = bodyRect.width - parseFloat(bodyStyle.paddingInlineEnd);
    const { offsetWidth: menuWidth, offsetHeight: menuHeight } = menu;
    const maxHeight = boxBottom - boxTop - menuHeight - GAP;
    let { width, height } = rect;
    let scale = Math.min(LIFT_SCALE, maxHeight / height);
    if (!lifted) {
      // Preserve the original preview size, constrain overflow, and allow scrolling.
      const preview = this.#previewRef.value!;
      width = Math.min(preview.offsetWidth, boxRight - boxLeft);
      height = Math.min(preview.offsetHeight, maxHeight);
      scale = 1;
    }
    const visualWidth = width * scale;
    const visualHeight = height * scale;
    const centerX = rect.left - bodyRect.left + rect.width / 2;
    const centerY = rect.top - bodyRect.top + rect.height / 2;
    const visualLeft = clamp(boxLeft, centerX - visualWidth / 2, boxRight - visualWidth);
    const visualTop = clamp(boxTop, centerY - visualHeight / 2, boxBottom - menuHeight - GAP - visualHeight);
    // Menu and content align on the same side.
    const alignStart = centerX < bodyRect.width / 2;
    return {
      top: visualTop - (height - visualHeight) / 2,
      left: visualLeft - (width - visualWidth) / 2,
      width,
      height,
      scale,
      menuTop: visualTop + visualHeight + GAP,
      menuLeft: clamp(boxLeft, alignStart ? visualLeft : visualLeft + visualWidth - menuWidth, boxRight - menuWidth),
      alignStart,
    };
  };

  #animate = (reverse = false) => {
    const { rect, lifted, layout } = this.#state;
    const options: KeyframeAnimationOptions = {
      duration: reverse ? DURATION_CLOSE : DURATION,
      easing: themeStore.timingFunction,
      // Keep ending state active until hidden
      fill: reverse ? 'forwards' : 'none',
      direction: reverse ? 'reverse' : 'normal',
    };
    const { left, top, width, height, scale, alignStart } = layout!;
    const bodyRect = this.#bodyRef.value!.getBoundingClientRect();
    // Expand from the position of the long-pressed element
    const offsetX = rect.left - bodyRect.left + rect.width / 2 - (left + width / 2);
    const offsetY = rect.top - bodyRect.top + rect.height / 2 - (top + height / 2);
    const menu = this.#menuRef.value!;
    menu.style.transformOrigin = `top ${alignStart ? 'left' : 'right'}`;
    return [
      this.#maskRef.value!.animate([{ opacity: 0 }, { opacity: 1 }], options),
      menu.animate(
        [
          { opacity: 0, scale: 0.6 },
          { opacity: 1, scale: 1 },
        ],
        options,
      ),
      (lifted ? this.#contentRef : this.#previewRef).value!.animate(
        [
          {
            translate: `${offsetX}px ${offsetY}px`,
            scale: lifted ? 1 : Math.min(rect.width / width, rect.height / height),
            opacity: lifted ? 1 : 0,
          },
          { translate: '0 0', scale, opacity: 1 },
        ],
        options,
      ),
    ];
  };

  @effect((i) => [i.#state.layout, i.open])
  #enter = () => {
    if (!this.open) return;
    if (!this.#state.layout) {
      this.#state({ layout: this.#calcLayout() });
      return;
    }
    this.#animate();
  };

  @effect((i) => [i.open])
  #closeWatcher = () => {
    if (!this.open || typeof CloseWatcher === 'undefined') return;
    const watcher = new CloseWatcher();
    watcher.addEventListener('close', this.#close);
    return () => watcher.destroy();
  };

  @mounted()
  #init = () => {
    if (this.#preview) {
      this.#layerRef.value!.showPopover();
      this.open = true;
      this.#state({ rect: this.#target!.getBoundingClientRect() });
      return;
    }
    // Triggers content click on long press release, intercepts during open period
    return addListener(
      this.#contentRef.value!,
      'click',
      (evt: Event) => {
        if (!this.open) return;
        evt.stopPropagation();
        evt.preventDefault();
      },
      { capture: true },
    );
  };

  render = () => {
    const { rect, lifted, layout } = this.#state;
    const position = layout
      ? styleMap({
          top: `${layout.top}px`,
          left: `${layout.left}px`,
          width: `${layout.width}px`,
          height: `${layout.height}px`,
          scale: `${layout.scale}`,
        })
      : undefined;
    return html`
      <div
        v-if=${lifted}
        style=${styleMap({ width: `${rect.width}px`, height: `${rect.height}px` })}
      ></div>
      <div
        v-if=${!this.#preview}
        ${this.#contentRef}
        ${longPress(this.#lift, { disabled: !this.menu?.length })}
        class=${classMap({ content: true, lifted })}
        style=${lifted ? position : undefined}
      >
        <slot></slot>
      </div>
      <div ${this.#layerRef} class="layer" popover="manual">
        <div ${this.#maskRef} class="mask" @click=${this.#close}></div>
        <div ${this.#bodyRef} class="body">
          <div
            v-if=${!!this.#preview}
            ${this.#previewRef}
            class="preview"
            part=${TapCalloutElement.preview}
            style=${position}
          >
            ${this.#preview}
          </div>
          <tap-options
            ${this.#menuRef}
            class="menu"
            part=${TapCalloutElement.menu}
            exportparts=${exportPartsMap({
              [TapOptionsElement.item]: TapCalloutElement.menuItem,
              [TapOptionsElement.separator]: TapCalloutElement.menuSeparator,
            })}
            style=${layout ? styleMap({ top: `${layout.menuTop}px`, left: `${layout.menuLeft}px` }) : undefined}
            .options=${this.menu?.map((item) => ({
              label: item.label,
              tagIcon: item.icon,
              danger: item.danger,
              disabled: item.disabled,
              onClick: item.disabled ? undefined : () => this.#onSelect(item),
            }))}
          ></tap-options>
        </div>
      </div>
    `;
  };
}

export const Callout = TapCalloutElement;
