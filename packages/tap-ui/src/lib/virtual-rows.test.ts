import { expect } from '@mantou/gem/test/utils';

import { VirtualRows } from './virtual-rows';

describe('virtual row sizes', () => {
  it('uses the exact range and spacers for a large uniform list', () => {
    const rows = new VirtualRows(100_000, 100);
    expect(rows.size).to.equal(10_000_000);
    expect(rows.window(10_000, 320)).to.eql({
      start: 96,
      end: 107,
      beforeHeight: 9600,
      afterHeight: 9_989_300,
    });
    expect(new VirtualRows(0, 100).window(0, 320)).to.eql({ start: 0, end: 0, beforeHeight: 0, afterHeight: 0 });
  });

  it('matches a linear prefix sum after uneven rows grow, shrink and return to the estimate', () => {
    const sizes = Array.from({ length: 128 }, () => 100);
    const rows = new VirtualRows(sizes.length, 100);
    for (const [index, size] of [
      [0, 20],
      [5, 150],
      [10, 48],
      [127, 175],
      [5, 100],
    ]) {
      sizes[index] = size;
      rows.set(index, size);
    }
    let offset = 0;
    for (const [index, size] of sizes.entries()) {
      expect(rows.offset(index)).to.equal(offset);
      expect(rows.rowAt(offset)).to.equal(index);
      expect(rows.rowAt(offset + size - 1)).to.equal(index);
      offset += size;
    }
    expect(rows.size).to.equal(offset);
  });
});
