import { expect, nextFrame } from '@mantou/gem/test/utils';

import { TapListElement } from './list';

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
