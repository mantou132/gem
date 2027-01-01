import { html } from '@mantou/gem/lib/element';
import { expect, nextFrame, waitUntil } from '@mantou/gem/test/utils';

import { TapListElement, TapListItemElement, TapOutsideElement } from './list';

describe('tap-list persistentState', () => {
  const saved = { beforeHeight: 600, renderList: [30, 31, 32], afterHeight: 400, scrollTop: 610 };
  const items = Array.from({ length: 53 }, (_, i) => i);
  let list: TapListElement;

  beforeEach(() => {
    list = new TapListElement();
    list.style.cssText = 'height: 60px; overflow: auto';
    list.infinite = true;
    list.getKey = (item) => item;
    list.persistentState = saved;
  });

  afterEach(() => list.remove());

  it('restores the rendered window and scroll offset before processing later updates', async () => {
    list.items = items;
    document.body.append(list);
    await Promise.resolve();
    expect(list.persistentState).to.eql(saved);

    list.items = [80, 81, 82];
    await Promise.resolve();
    expect(list.persistentState.renderList).to.eql([80, 81, 82]);
  });

  it('clears the virtual window and spacers when items become empty', async () => {
    list.items = items;
    document.body.append(list);
    await Promise.resolve();

    list.items = [];
    await Promise.resolve();
    expect(list.persistentState.beforeHeight).to.equal(0);
    expect(list.persistentState.afterHeight).to.equal(0);
    expect(list.persistentState.renderList).to.eql([]);

    list.items = [80, 81, 82];
    await Promise.resolve();
    expect(list.persistentState.renderList).to.eql([80, 81, 82]);
    expect(list.persistentState.beforeHeight).to.equal(0);
  });

  it('rebuilds the first visible items after inserting gaps into a filtered list', async () => {
    list.persistentState = undefined;
    list.items = [1, 4, 7];
    document.body.append(list);
    await nextFrame();
    await nextFrame();

    list.items = Array.from({ length: 14 }, (_, i) => i + 1);
    await nextFrame();
    await nextFrame();

    expect(list.persistentState.beforeHeight).to.equal(0);
    expect(list.persistentState.renderList[0]).to.equal(1);
  });

  for (const data of [
    [30, 32],
    [32, 31, 30],
    [30, 33, 31, 32],
  ]) {
    it(`discards a stale window for keys ${data}`, async () => {
      list.items = data;
      document.body.append(list);
      await Promise.resolve();
      expect(list.persistentState.renderList).to.eql(data);
    });
  }
});

describe('tap-list virtual rows', () => {
  let host: HTMLDivElement;
  let list: TapListElement;

  const items = (length: number) => Array.from({ length }, (_, i) => i);
  const visibleItems = () => {
    const rect = host.getBoundingClientRect();
    return [...list.shadowRoot!.querySelectorAll<TapListItemElement>('tap-list-item')].filter((ele) => {
      const { top, bottom } = ele.getBoundingClientRect();
      return bottom > rect.top && top < rect.bottom;
    });
  };
  const visibleKeys = () => visibleItems().map((ele) => ele.item);
  const settle = async () => {
    for (let i = 0; i < 5; i++) await nextFrame();
  };

  beforeEach(() => {
    host = document.createElement('div');
    host.style.cssText = 'height: 320px; width: 800px; overflow: auto';
    list = new TapListElement();
    list.infinite = true;
    list.getKey = (item) => item;
    host.append(list);
  });

  afterEach(() => host.remove());

  it('keeps a bounded DOM window when jumping across 10,000 uniform items', async () => {
    list.renderItem = (item) => html`<div style="height: 100px">${item}</div>`;
    list.items = items(10_000);
    const shown = new Set<number>();
    list.addEventListener('itemshow', (event) => shown.add((event as CustomEvent<number>).detail));
    document.body.append(host);
    await waitUntil(() => host.scrollHeight === 1_000_001);
    for (const top of [100, 100_000, 300_000, 600, 0]) {
      host.scrollTop = top;
      await waitUntil(() => visibleKeys()[0] === top / 100);
      expect(visibleKeys()).to.eql(items(4).map((i) => i + top / 100));
      expect(list.persistentState.renderList.length).to.be.lessThan(15);
    }
    await waitUntil(() => shown.has(0));
    list.shadowRoot!.querySelector('[part=after-outside]')!.dispatchEvent(new CustomEvent('show'));
    await settle();
    expect(list.persistentState.beforeHeight).to.equal(0);
    expect(visibleKeys()[0]).to.equal(0);
  });

  for (const grid of [false, true]) {
    it(`preserves the visible anchor in a variable-height ${grid ? 'grid' : 'list'}`, async () => {
      if (grid) {
        const style = document.createElement('style');
        style.textContent =
          'tap-list::part(list) { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; }';
        host.prepend(style);
      }
      list.renderItem = (item: number) => html`<div style="height: ${50 + (item % 5) * 25}px">${item}</div>`;
      list.items = items(500);
      document.body.append(host);
      await settle();
      host.scrollTop = 1500;
      await settle();
      const first = visibleItems()[0];
      const key = first.item;
      const offset = first.getBoundingClientRect().top;
      const prefix = items(grid ? 5 : 4).map((i) => i + 1000);
      list.items = [...prefix, ...list.items];
      await settle();
      expect(visibleKeys()[0]).to.equal(key);
      expect(visibleItems()[0].getBoundingClientRect().top).to.be.closeTo(offset, 1);
      list.items = list.items.filter((item) => item < 1000);
      await settle();
      expect(visibleKeys()[0]).to.equal(key);
      expect(visibleItems()[0].getBoundingClientRect().top).to.be.closeTo(offset, 1);
      host.style.width = '520px';
      await settle();
      expect(visibleKeys()).to.include(key);

      list.items = list.items.filter((item) => item % 3 === 0);
      await settle();
      expect(visibleKeys().length).to.be.greaterThan(0);
      expect(visibleKeys().every((item) => item % 3 === 0)).to.be.true;
    });
  }

  it('keeps the visible key and its offset when an overscan row changes height', async () => {
    list.getKey = (item) => item.id;
    list.renderItem = (item: { id: number; height: number }) =>
      html`<div style="height: ${item.height}px">${item.id}</div>`;
    list.items = items(500).map((id) => ({ id, height: 100 }));
    document.body.append(host);
    await waitUntil(() => host.scrollHeight === 50_001);
    host.scrollTop = 1500;
    await waitUntil(() => visibleItems()[0]?.item.id === 15);
    const offset = visibleItems()[0].getBoundingClientRect().top;
    list.items = list.items.map((item) => (item.id === 13 ? { ...item, height: 180 } : item));
    await settle();
    expect(visibleItems()[0].item.id).to.equal(15);
    expect(visibleItems()[0].getBoundingClientRect().top).to.be.closeTo(offset, 1);
    expect(host.scrollTop).to.equal(1580);
  });

  it('switches between basic and virtual rendering without changing the list API', async () => {
    list.infinite = false;
    list.renderItem = (item) => html`<div style="height: 100px">${item}</div>`;
    list.items = items(100);
    document.body.append(host);
    await waitUntil(() => list.shadowRoot!.querySelectorAll('tap-list-item').length === 100);
    const sentinel = list.shadowRoot!.querySelector<TapOutsideElement>('tap-list-outside[part=after-outside]')!;
    expect(sentinel.visibilityObserverDisabled).to.be.false;
    list.infinite = true;
    await waitUntil(() => list.shadowRoot!.querySelectorAll('tap-list-item').length < 15);
    expect(sentinel.visibilityObserverDisabled).to.be.true;
    host.scrollTop = 1500;
    await waitUntil(() => visibleKeys()[0] === 15);
    list.infinite = false;
    await waitUntil(() => list.shadowRoot!.querySelectorAll('tap-list-item').length === 100);
    expect(list.shadowRoot!.querySelector('tap-list-outside[part=after-outside]')).to.equal(sentinel);
    expect(sentinel.visibilityObserverDisabled).to.be.false;
    expect(visibleKeys()[0]).to.equal(15);
  });

  it('emits both loading events at the data boundaries without trimming the visible rows', async () => {
    list.renderItem = (item) => html`<div style="height: 100px">${item}</div>`;
    list.items = items(100);
    let forward = 0;
    let backward = 0;
    list.addEventListener('forward', () => forward++);
    list.addEventListener('backward', () => backward++);
    document.body.append(host);
    await waitUntil(() => forward > 0);
    await waitUntil(() => host.scrollHeight === 10_001);
    host.scrollTop = host.scrollHeight;
    await waitUntil(() => backward > 0);
    expect(visibleKeys().at(-1)).to.equal(99);
    host.scrollTop = 0;
    await waitUntil(() => forward > 1);
    expect(visibleKeys()[0]).to.equal(0);
  });
});

describe('automatic observer opt-out', () => {
  it('disables and reenables visibility observation on the same element', async () => {
    const element = new TapOutsideElement();
    element.style.cssText = 'position: fixed; left: 0; top: 0; width: 100px; height: 100px';
    element.setAttribute('visibility-observer-disabled', '');
    const events: string[] = [];
    element.addEventListener('show', () => events.push('show'));
    element.addEventListener('hide', () => events.push('hide'));
    document.body.append(element);
    try {
      await nextFrame();
      await nextFrame();
      expect(element.visibilityObserverDisabled).to.be.true;
      expect(events).to.eql([]);

      element.removeAttribute('visibility-observer-disabled');
      await waitUntil(() => element.visible);
      expect(events).to.eql(['show']);

      element.visibilityObserverDisabled = true;
      expect(element.hasAttribute('visibility-observer-disabled')).to.be.true;
      await nextFrame();
      element.style.left = '-200px';
      await nextFrame();
      await nextFrame();
      expect(events).to.eql(['show']);

      element.visibilityObserverDisabled = false;
      await waitUntil(() => !element.visible);
      expect(events).to.eql(['show', 'hide']);
    } finally {
      element.remove();
    }
  });

  it('controls resize and visibility independently, including a pending throttled resize', async () => {
    const element = new TapListItemElement();
    element.style.cssText = 'position: fixed; left: 0; top: 0; width: 100px; height: 100px';
    element.setAttribute('resize-observer-disabled', '');
    element.setAttribute('visibility-observer-disabled', '');
    let resizes = 0;
    element.addEventListener('resize', () => resizes++);
    document.body.append(element);
    try {
      await nextFrame();
      await nextFrame();
      expect(element.borderBoxSize.blockSize).to.equal(0);
      expect(resizes).to.equal(0);
      element.removeAttribute('visibility-observer-disabled');
      await waitUntil(() => element.visible);
      expect(resizes).to.equal(0);

      element.removeAttribute('resize-observer-disabled');
      await waitUntil(() => element.borderBoxSize.blockSize === 100);
      expect(resizes).to.equal(1);
      element.style.height = '120px';
      await nextFrame();
      await nextFrame();
      element.resizeObserverDisabled = true;
      await nextFrame();
      const previous = resizes;
      element.style.height = '200px';
      await new Promise((resolve) => setTimeout(resolve, 350));
      expect(resizes).to.equal(previous);
      expect(element.visible).to.be.true;
      expect(element.hasAttribute('resize-observer-disabled')).to.be.true;

      element.resizeObserverDisabled = false;
      await waitUntil(() => element.borderBoxSize.blockSize === 200);
      expect(element.hasAttribute('resize-observer-disabled')).to.be.false;
      expect(resizes).to.equal(previous + 1);
    } finally {
      element.remove();
    }
  });
});
