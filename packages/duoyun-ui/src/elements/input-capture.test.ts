import { aTimeout, expect, nextFrame } from '@mantou/gem/test/utils';

import { DuoyunInputCaptureElement } from './input-capture';

describe('dy-input-capture', () => {
  let capture: DuoyunInputCaptureElement;

  const labels = () => [...capture.shadowRoot!.querySelectorAll('kbd')].map((key) => key.textContent);
  const pressed = () => [...capture.shadowRoot!.querySelectorAll('kbd[data-pressed]')].map((key) => key.textContent);
  const pointer = () => capture.shadowRoot!.querySelector('.circle');

  const keyboard = (type: string, code: string, options = {}) => {
    window.dispatchEvent(new KeyboardEvent(type, { code, ...options }));
  };
  const pointerEvent = (type: string, pointerId = 1) => {
    window.dispatchEvent(new PointerEvent(type, { pointerId, clientX: 20, clientY: 30 }));
  };

  beforeEach(async () => {
    capture = new DuoyunInputCaptureElement();
    document.body.append(capture);
    await nextFrame();
  });

  afterEach(() => capture.remove());

  it('shows held keys and ignores repeat events; briefly retains released labels', async () => {
    capture.releaseDelay = 500;
    keyboard('keydown', 'ArrowUp');
    keyboard('keydown', 'KeyA');
    keyboard('keydown', 'KeyA', { repeat: true });
    await aTimeout(600);
    expect(labels()).to.eql(['↑', 'A']);
    expect(pressed()).to.eql(['↑', 'A']);

    keyboard('keyup', 'ArrowUp');
    await nextFrame();
    expect(labels()).to.eql(['↑', 'A']);
    expect(pressed()).to.eql(['A']);
    await aTimeout(600);
    expect(labels()).to.eql(['A']);
  });

  it('renders a compact non-interactive overlay and distinguishes held labels', async () => {
    keyboard('keydown', 'KeyA');
    keyboard('keydown', 'KeyB');
    keyboard('keyup', 'KeyA');
    await nextFrame();
    const container = capture.shadowRoot!.querySelector<HTMLElement>('.container')!;
    const keys = [...container.querySelectorAll('kbd')];
    expect(container.getBoundingClientRect().width < window.innerWidth).to.equal(true);
    expect(getComputedStyle(container).pointerEvents).to.equal('none');
    expect(getComputedStyle(keys[0]).backgroundColor).not.to.equal(getComputedStyle(keys[1]).backgroundColor);
    expect(getComputedStyle(keys[0]).color).not.to.equal(getComputedStyle(keys[1]).color);
  });

  it('retains short taps for one second by default', async () => {
    expect(capture.releaseDelay).to.equal(1000);
    keyboard('keydown', 'KeyA');
    keyboard('keyup', 'KeyA');
    await aTimeout(700);
    expect(labels()).to.eql(['A']);
    expect(pressed()).to.eql([]);
    await aTimeout(400);
    expect(labels()).to.eql([]);
  });

  it('supports longer release delays and exposes the pressed styling part', async () => {
    capture.releaseDelay = 1500;
    keyboard('keydown', 'KeyA');
    await nextFrame();
    expect(capture.shadowRoot!.querySelector('kbd')!.part.contains('pressed')).to.equal(true);
    keyboard('keyup', 'KeyA');
    await aTimeout(1000);
    expect(labels()).to.eql(['A']);
    expect(capture.shadowRoot!.querySelector('kbd')!.part.contains('pressed')).to.equal(false);
    await aTimeout(600);
    expect(labels()).to.eql([]);
  });

  it('limits recently released labels without removing held keys', async () => {
    keyboard('keydown', 'ArrowUp');
    for (const code of ['KeyA', 'KeyB', 'KeyC', 'KeyD', 'KeyE', 'KeyF', 'KeyG', 'KeyH', 'KeyI', 'KeyJ']) {
      keyboard('keydown', code);
      keyboard('keyup', code);
    }
    await nextFrame();
    expect(labels()).to.eql(['↑', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']);
    expect(pressed()).to.eql(['↑']);
  });

  it('cancels an old release timer when the same key is pressed again', async () => {
    capture.releaseDelay = 500;
    keyboard('keydown', 'KeyA');
    keyboard('keyup', 'KeyA');
    await aTimeout(200);
    keyboard('keydown', 'KeyA');
    await aTimeout(450);
    expect(pressed()).to.eql(['A']);
  });

  it('displays external labels instead of raw keyboard input and returns to native capture', async () => {
    capture.releaseDelay = 500;
    capture.keys = ['P1 ↑', 'P2 A'];
    await nextFrame();
    await nextFrame();
    keyboard('keydown', 'KeyW');
    await aTimeout(600);
    expect(pressed()).to.eql(['P1 ↑', 'P2 A']);

    capture.keys = ['P2 A'];
    await nextFrame();
    await nextFrame();
    expect(labels()).to.eql(['P1 ↑', 'P2 A']);
    expect(pressed()).to.eql(['P2 A']);
    await aTimeout(600);
    expect(labels()).to.eql(['P2 A']);

    capture.keys = undefined;
    await nextFrame();
    keyboard('keydown', 'KeyW');
    await nextFrame();
    expect(pressed()).to.eql(['W']);
  });

  it('clears held keys on blur and does not capture editing input', async () => {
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

  it('tracks the pointer independently and immediately hides it when disabled', async () => {
    pointerEvent('pointerdown');
    await nextFrame();
    expect(pointer()).not.to.equal(null);
    pointerEvent('pointerup', 2);
    await nextFrame();
    expect(pointer()).not.to.equal(null);

    capture.pointerDisabled = true;
    await nextFrame();
    expect(pointer()).to.equal(null);
    capture.pointerDisabled = false;
    await nextFrame();
    expect(pointer()).to.equal(null);
    pointerEvent('pointerdown');
    await nextFrame();
    expect(pointer()).not.to.equal(null);
    pointerEvent('pointercancel');
    await nextFrame();
    expect(pointer()).to.equal(null);
  });

  it('restores controlled labels when reconnecting with unchanged keys', async () => {
    capture.keys = ['A'];
    await nextFrame();
    await nextFrame();
    expect(pressed()).to.eql(['A']);
    capture.remove();
    document.body.append(capture);
    await nextFrame();
    await nextFrame();
    expect(pressed()).to.eql(['A']);
  });

  it('removes input listeners on disconnect and can reconnect', async () => {
    capture.remove();
    keyboard('keydown', 'KeyX');
    pointerEvent('pointerdown');
    document.body.append(capture);
    await nextFrame();
    expect(labels()).to.eql([]);
    expect(pointer()).to.equal(null);
    keyboard('keydown', 'KeyA');
    await nextFrame();
    expect(pressed()).to.eql(['A']);
  });
});
