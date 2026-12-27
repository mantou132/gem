import type { Emitter } from '../../lib/decorators';
import { adoptedStyle, attribute, emitter, mounted, state } from '../../lib/decorators';
import { css, GemElement } from '../../lib/reactive';

export type PanEventDetail = {
  // movement
  x: number;
  y: number;
  clientX: number;
  clientY: number;
  timeStamp: number;
  isPrimary: boolean;
  pointerId: number;
  pressed: boolean;
};
export interface SwipeEventDetail {
  direction: 'top' | 'right' | 'bottom' | 'left';
  speed: number; // px/ms
}
export interface PinchEventDetail {
  // center base viewport
  x: number;
  y: number;
  scale: number;
}
export interface RotateEventDetail {
  // center base viewport
  x: number;
  y: number;
  rotate: number;
}
export interface EndEventDetail {
  /** The original event of the end gesture can be distinguished by type: lift, cancel, or leave. */
  event: PointerEvent;
  /** Did the current gesture trigger a press? Retain this state even when canceled. */
  pressed: boolean;
}

// Empirical parameters for swipe sensation, not UIKit's public thresholds. Coordinate unit is CSS px.
const SWIPE_TIME_WINDOW = 100;
const SWIPE_MIN_SPEED = 0.3; // px/ms
const SWIPE_MIN_DISTANCE = 20;
const SWIPE_DIRECTION_SLOP = 10;

/** Locks the direction of the touch gesture once the movement exceeds this distance, behaving like iOS by assigning a single gesture direction per touch. */
export const AXIS_LOCK_SLOP = 10;
/** Determine bias toward longitudinal direction. Swiping or pulling down is not intercepted due to lateral thumb tremor. */
export const AXIS_LOCK_BIAS = 1.5;

/** Locks direction based on displacement from relative origin, returns `undefined` if displacement is insufficient. */
export function lockAxis(dx: number, dy: number): 'x' | 'y' | undefined {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < AXIS_LOCK_SLOP) return;
  return Math.abs(dx) > Math.abs(dy) * AXIS_LOCK_BIAS ? 'x' : 'y';
}

/** Viewport coordinates in CSS pixels and a monotonic timestamp in milliseconds. */
export interface GestureSample {
  clientX: number;
  clientY: number;
  timeStamp: number;
}

/** Detect the final flick from chronological samples, including the release position and pause. */
export function getSwipe(
  startEvent: GestureSample,
  moves: readonly GestureSample[],
  evt: GestureSample,
  getMovementX?: (x: number) => number,
  getMovementY?: (y: number) => number,
): SwipeEventDetail | undefined {
  const targetTime = Math.max(startEvent.timeStamp, evt.timeStamp - SWIPE_TIME_WINDOW);
  let sample: GestureSample = evt;
  let furthest = sample;
  let axis: 'clientX' | 'clientY' | undefined;
  let sign = 0;

  for (let i = moves.length - 1; i >= -1; i--) {
    const previous = i < 0 ? startEvent : moves[i];
    if (previous.timeStamp >= sample.timeStamp) continue;
    // Use lift-off time as the window endpoint, interpolate boundaries, and mitigate the impact of event sampling frequency on velocity.
    const timeStamp = Math.max(targetTime, previous.timeStamp);
    const ratio = (timeStamp - previous.timeStamp) / (sample.timeStamp - previous.timeStamp);
    sample = {
      clientX: previous.clientX + (sample.clientX - previous.clientX) * ratio,
      clientY: previous.clientY + (sample.clientY - previous.clientY) * ratio,
      timeStamp,
    };
    const dx = evt.clientX - sample.clientX;
    const dy = evt.clientY - sample.clientY;
    if (!axis && Math.max(Math.abs(dx), Math.abs(dy)) >= SWIPE_DIRECTION_SLOP) {
      axis = Math.abs(dx) >= Math.abs(dy) ? 'clientX' : 'clientY';
      sign = Math.sign(evt[axis] - sample[axis]);
    }
    if (axis) {
      if ((furthest[axis] - sample[axis]) * sign >= 0) {
        furthest = sample;
      } else if ((sample[axis] - furthest[axis]) * sign >= SWIPE_DIRECTION_SLOP) {
        // Use only the final segment after a clear reversal. Ignore minor jitter when determining flick direction.
        sample = furthest;
        break;
      }
    }
    if (timeStamp <= targetTime) break;
  }

  const duration = evt.timeStamp - sample.timeStamp;
  if (duration <= 0) return;
  const dx = evt.clientX - sample.clientX;
  const dy = evt.clientY - sample.clientY;
  const horizontal = Math.abs(dx) > Math.abs(dy);
  if (Math.abs(dx) === Math.abs(dy)) return;
  const movement = horizontal ? (getMovementX?.(dx) ?? dx) : (getMovementY?.(dy) ?? dy);
  const distance = Math.abs(movement);
  const speed = distance / duration;
  if (distance < SWIPE_MIN_DISTANCE || speed < SWIPE_MIN_SPEED) return;
  const direction = horizontal ? (movement > 0 ? 'right' : 'left') : movement > 0 ? 'bottom' : 'top';
  return { direction, speed };
}

function angleAB(
  a: number,
  b: number,
  c: number,
  { clientX: x1, clientY: y1 }: PanEventDetail,
  { clientX: x2, clientY: y2 }: PanEventDetail,
  { clientX: x3, clientY: y3 }: PanEventDetail,
) {
  // https://en.wikipedia.org/wiki/Law_of_cosines
  // https://blog.csdn.net/z278930050/article/details/53319091
  return (
    Math.sign((x2 - x1) * (y3 - y2) - (y2 - y1) * (x3 - x2)) * Math.acos((a ** 2 + b ** 2 - c ** 2) / (2 * a * b)) * 180
  );
}

const style = css`
  @layer {
    &:where(:not([hidden])) {
      display: block;
      user-select: none;
      touch-action: none;
    }
    /* Common values, compatible with browsers that do not support attr() in touch-action */
    &:where([touch-action='auto']) {
      touch-action: auto;
    }
    &:where([touch-action='manipulation']) {
      touch-action: manipulation;
    }
    &:where([touch-action='pan-x']) {
      touch-action: pan-x;
    }
    &:where([touch-action='pan-y']) {
      touch-action: pan-y;
    }
    /* Supports arbitrary values. Attr() without type is a string, which is ineffective for touch-action. */
    @supports (touch-action: attr(touch-action type(*), none)) {
      &:where([touch-action]) {
        touch-action: attr(touch-action type(*), none);
      }
    }
  }
`;

/**
 * Block-level elements. If set to `contents`, the content block must have `touch-action: none`.
 * https://javascript.info/pointer-events#event-pointercancel
 * On mobile devices, `touch-action` must be set to enable native actions such as scrolling.
 */
@adoptedStyle(style)
export class GemGestureElement extends GemElement {
  @emitter pan: Emitter<PanEventDetail>;
  @emitter pinch: Emitter<PinchEventDetail>;
  @emitter rotate: Emitter<RotateEventDetail>;
  @emitter swipe: Emitter<SwipeEventDetail>;
  @emitter press: Emitter<PointerEvent>;
  @emitter end: Emitter<EndEventDetail>;

  @attribute touchAction: string;

  @state grabbing: boolean;

  #pressed = false; // Suppress other events after a press.
  #gestureTriggered = false; // Exclude movement handled by touchAction.
  #axis?: 'x' | 'y'; // Axis locked for this single-touch gesture when touchAction is set.
  #multiTouch = false;
  #pressTimer: ReturnType<typeof setTimeout> | number = 0;

  #startEventMap: Map<number, PointerEvent> = new Map();

  #getMoves = (pointerId: number) => {
    return this.movesMap.get(pointerId) || [];
  };

  #getStartEvent = (pointerId: number) => {
    return this.#startEventMap.get(pointerId) as PointerEvent;
  };

  #getOtherLastMove = (pointerId: number) => {
    for (const id of this.#startEventMap.keys()) {
      if (id !== pointerId) {
        const moves = this.#getMoves(id);
        return moves[moves.length - 1] || this.#getStartEvent(id);
      }
    }
  };

  // Browser-directed movements, as well as displacements before and outside of direction locking, do not belong to this element.
  #getMovementX = (x: number) => {
    const touchAction = this.touchAction;
    if (
      (touchAction.includes('pan-right') && x > 0) ||
      (touchAction.includes('pan-left') && x < 0) ||
      touchAction.includes('pan-x') ||
      (touchAction.includes('pan-') && this.#axis !== 'x')
    ) {
      return 0;
    }
    return x;
  };

  #getMovementY = (y: number) => {
    const touchAction = this.touchAction;
    if (
      (touchAction.includes('pan-down') && y > 0) ||
      (touchAction.includes('pan-up') && y < 0) ||
      touchAction.includes('pan-y') ||
      (touchAction.includes('pan-') && this.#axis !== 'y')
    ) {
      return 0;
    }
    return y;
  };

  #onStart = (evt: PointerEvent) => {
    this.#multiTouch = this.#startEventMap.size > 0;
    this.grabbing = true;
    evt.stopPropagation();
    this.setPointerCapture(evt.pointerId);
    this.movesMap.set(evt.pointerId, []);
    this.#startEventMap.set(evt.pointerId, evt);
    if (evt.isPrimary) {
      this.#pressed = false;
      this.#gestureTriggered = false;
      this.#axis = undefined;
      this.#pressTimer = setTimeout(() => {
        this.press(evt);
        this.#pressed = true;
        this.#gestureTriggered = true;
      }, 251);
    }
  };

  #onMove = (evt: PointerEvent) => {
    const { pointerId, clientX, clientY, isPrimary, pointerType, timeStamp } = evt;
    if (this.hasPointerCapture(pointerId)) {
      const moves = this.#getMoves(pointerId);
      const startEvent = this.#getStartEvent(pointerId);
      if (!startEvent) return;
      const lastMove = moves[moves.length - 1] || startEvent;
      // Firefox contextmenu after trigger
      if (!lastMove) return;
      // https://bugs.webkit.org/show_bug.cgi?id=220194
      // https://bugs.chromium.org/p/chromium/issues/detail?id=1092358
      const movementX = clientX - lastMove.clientX;
      const movementY = clientY - lastMove.clientY;
      if (!this.#axis && this.#startEventMap.size === 1) {
        this.#axis = lockAxis(clientX - startEvent.clientX, clientY - startEvent.clientY);
      }
      const move = {
        x: this.#getMovementX(movementX),
        y: this.#getMovementY(movementY),
        clientX,
        clientY,
        timeStamp,
        isPrimary,
        pointerId,
        pressed: this.#pressed,
      };
      moves.push(move);
      this.pan(move);

      if (this.#startEventMap.size !== 1) {
        this.#gestureTriggered = true;
        const secondaryPoint = this.#getOtherLastMove(pointerId) as PanEventDetail;
        const moveLen = Math.sqrt(movementX ** 2 + movementY ** 2);
        const distanceLen = Math.sqrt(
          (lastMove.clientX - secondaryPoint.clientX) ** 2 + (lastMove.clientY - secondaryPoint.clientY) ** 2,
        );
        const newDistanceLen = Math.sqrt(
          (clientX - secondaryPoint.clientX) ** 2 + (clientY - secondaryPoint.clientY) ** 2,
        );
        const x = (lastMove.clientX + secondaryPoint.clientX) / 2;
        const y = (lastMove.clientY + secondaryPoint.clientY) / 2;
        this.pinch({ x, y, scale: newDistanceLen / distanceLen });
        this.rotate({ x, y, rotate: angleAB(newDistanceLen, distanceLen, moveLen, secondaryPoint, lastMove, move) });
      } else if (move.x || move.y) {
        // After filtering with touch-action, if there is still displacement, it indicates the gesture has been claimed by this element.
        this.#gestureTriggered = true;
      }

      const accuracy = pointerType === 'touch' ? 5 : 0;
      if (
        Math.abs(movementX) > accuracy ||
        Math.abs(movementY) > accuracy ||
        Math.abs(move.clientX - startEvent.clientX) > accuracy ||
        Math.abs(move.clientY - startEvent.clientY) > accuracy
      ) {
        clearTimeout(this.#pressTimer);
      }
    }
  };

  #onMoveSet = (evt: PointerEvent) => {
    evt.stopPropagation();
    // https://bugs.webkit.org/show_bug.cgi?id=210454
    const events = 'getCoalescedEvents' in evt ? evt.getCoalescedEvents() : [];
    if (events.length) {
      events.forEach((event) => this.#onMove(event));
    } else {
      this.#onMove(evt);
    }
  };

  #getSwipe = (evt: PointerEvent): SwipeEventDetail | undefined => {
    return getSwipe(
      this.#getStartEvent(evt.pointerId),
      this.#getMoves(evt.pointerId),
      evt,
      this.#getMovementX,
      this.#getMovementY,
    );
  };

  #onEnd = async (evt: PointerEvent) => {
    evt.stopPropagation();
    const { pointerId } = evt;
    if (!this.#startEventMap.has(pointerId)) return;
    clearTimeout(this.#pressTimer);

    const moves = this.movesMap.get(pointerId);
    // auto release: https://javascript.info/pointer-events#pointer-capturing
    const swipe =
      evt.type === 'pointerup' &&
      !this.#pressed &&
      !this.#multiTouch &&
      this.hasPointerCapture(pointerId) &&
      this.#getSwipe(evt);
    // The end processor must first obtain the current swing velocity to determine whether to rebound or continue sliding.
    if (swipe) this.swipe(swipe);

    this.#startEventMap.delete(pointerId);
    const ended = this.#startEventMap.size === 0;
    if (ended) {
      this.grabbing = false;
      this.#gestureTriggered = false;
      this.end({ event: evt, pressed: this.#pressed });
    }

    // Ensure the external end event handler can access it, and do not delete the new gesture record.
    await Promise.resolve();
    if (this.movesMap.get(pointerId) === moves) this.movesMap.delete(pointerId);
  };

  #preventDefault = (evt: Event) => evt.preventDefault();

  #onLeave = (evt: PointerEvent) => {
    if (!this.hasPointerCapture(evt.pointerId)) this.#onEnd(evt);
  };

  #onTouchMove = (evt: TouchEvent) => {
    if (this.#gestureTriggered) evt.preventDefault();
  };

  @mounted()
  #init = () => {
    this.addEventListener('pointerdown', this.#onStart);
    this.addEventListener('pointermove', this.#onMoveSet);
    this.addEventListener('pointerup', this.#onEnd);
    this.addEventListener('pointerleave', this.#onLeave);
    // Why does a blank area trigger `pointercancel` automatically?
    this.addEventListener('pointercancel', this.#onEnd);
    this.addEventListener('lostpointercapture', this.#onEnd);

    this.addEventListener('dragstart', this.#preventDefault);
    this.addEventListener('touchmove', this.#onTouchMove, { passive: false });
  };

  /** Pointer move event recording for a single gesture */
  movesMap: Map<number, PanEventDetail[]> = new Map();
}
