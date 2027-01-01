import { aTimeout, createFakeTimers, expect, nextFrame } from '@mantou/gem/test/utils';

import { DuoyunInputCaptureElement } from './input-capture';

describe('dy-input-capture', () => {
  let capture: DuoyunInputCaptureElement;

  const labels = () => [...capture.shadowRoot!.querySelectorAll('kbd')].map((key) => key.textContent);
  const pointer = () => capture.shadowRoot!.querySelector('.circle');

  const keyboard = (type: string, code: string, options = {}) => {
    window.dispatchEvent(new KeyboardEvent(type, { code, ...options }));
  };
  const pointerEvent = (type: string, pointerId = 1, clientX = 20) => {
    window.dispatchEvent(new PointerEvent(type, { pointerId, clientX, clientY: 30 }));
  };

  beforeEach(async () => {
    capture = new DuoyunInputCaptureElement();
    document.body.append(capture);
    await nextFrame();
  });

  afterEach(() => capture.remove());

  it('retains chronological tap sequence, including repeated distinct taps', async () => {
    keyboard('keydown', 'ArrowUp');
    keyboard('keyup', 'ArrowUp');
    keyboard('keydown', 'KeyA');
    keyboard('keydown', 'KeyA', { repeat: true });
    keyboard('keyup', 'KeyA');
    keyboard('keydown', 'KeyA');
    keyboard('keyup', 'KeyA');
    await nextFrame();
    expect(labels()).to.eql(['↑', 'A', 'A']);
  });

  it('retains the complete sequence until one second of inactivity', async () => {
    keyboard('keydown', 'KeyA');
    keyboard('keyup', 'KeyA');
    await aTimeout(600);
    keyboard('keydown', 'KeyB');
    await aTimeout(600);
    expect(labels()).to.eql(['A', 'B']);
    await aTimeout(500);
    expect(labels()).to.eql([]);
  });

  it('keeps the sequence during auto-repeat and clears one second after the last repeat', async () => {
    const timers = createFakeTimers();
    timers.install();
    try {
      keyboard('keydown', 'KeyA');
      timers.tick(600);
      keyboard('keydown', 'KeyA', { repeat: true });
      timers.tick(600);
      await nextFrame();
      expect(labels()).to.eql(['A']);
      keyboard('keydown', 'KeyA', { repeat: true });
      timers.tick(999);
      await nextFrame();
      expect(labels()).to.eql(['A']);
      timers.tick(1);
      await nextFrame();
      expect(labels()).to.eql([]);

      keyboard('keydown', 'KeyA', { repeat: true });
      await nextFrame();
      expect(labels()).to.eql([]);
    } finally {
      timers.uninstall();
    }
  });

  it('limits the sequence to the most recent six taps', async () => {
    for (const code of ['KeyA', 'KeyB', 'KeyC', 'KeyD', 'KeyE', 'KeyF', 'KeyG', 'KeyH']) {
      keyboard('keydown', code);
      keyboard('keyup', code);
    }
    await nextFrame();
    expect(labels()).to.eql(['C', 'D', 'E', 'F', 'G', 'H']);
  });

  it('renders large readable sequence text without interactive boxes', async () => {
    keyboard('keydown', 'KeyA');
    keyboard('keyup', 'KeyA');
    keyboard('keydown', 'KeyB');
    await nextFrame();
    const container = capture.shadowRoot!.querySelector<HTMLElement>('.container')!;
    const keys = [...container.querySelectorAll('kbd')];
    expect(parseFloat(getComputedStyle(keys[0]).fontSize) >= 28).to.equal(true);
    expect(getComputedStyle(container).pointerEvents).to.equal('none');
    expect(getComputedStyle(keys[0]).backgroundColor).to.equal('rgba(0, 0, 0, 0)');
    expect(getComputedStyle(keys[0]).backgroundColor).to.equal(getComputedStyle(keys[1]).backgroundColor);
  });

  it('clears the sequence on blur and does not capture editing input', async () => {
    keyboard('keydown', 'KeyA');
    await nextFrame();
    window.dispatchEvent(new Event('blur'));
    await nextFrame();
    expect(labels()).to.eql([]);

    keyboard('keydown', 'KeyA');
    const input = document.createElement('input');
    input.type = 'password';
    document.body.append(input);
    try {
      input.focus();
      input.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB', bubbles: true, composed: true }));
      await nextFrame();
      expect(labels()).to.eql([]);
    } finally {
      input.remove();
    }
  });

  it('tracks the pointer by ID and clears it on cancel', async () => {
    pointerEvent('pointerdown');
    await nextFrame();
    expect(pointer()).not.to.equal(null);
    const left = getComputedStyle(pointer()!).left;
    pointerEvent('pointermove', 2, 60);
    pointerEvent('pointerup', 2);
    await nextFrame();
    expect(pointer()).not.to.equal(null);
    expect(getComputedStyle(pointer()!).left).to.equal(left);
    pointerEvent('pointermove', 1, 80);
    await nextFrame();
    expect(getComputedStyle(pointer()!).left).to.equal('80px');
    pointerEvent('pointercancel');
    await nextFrame();
    expect(pointer()).to.equal(null);
  });

  it('removes input listeners and pending sequence timer on disconnect', async () => {
    keyboard('keydown', 'KeyA');
    capture.remove();
    keyboard('keydown', 'KeyX');
    pointerEvent('pointerdown');
    document.body.append(capture);
    await nextFrame();
    expect(labels()).to.eql([]);
    expect(pointer()).to.equal(null);
    await aTimeout(600);
    keyboard('keydown', 'KeyA');
    await aTimeout(500);
    expect(labels()).to.eql(['A']);
  });
});
