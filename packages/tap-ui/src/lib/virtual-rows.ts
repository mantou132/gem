// Sizes include the gap following a row. A Fenwick tree stores measured deviations
// from the estimate, so uniform lists need only arithmetic.
export class VirtualRows {
  #tree?: Float64Array;
  #sizes = new Map<number, number>();

  constructor(
    readonly count: number,
    readonly estimate: number,
  ) {}

  get size() {
    return this.offset(this.count);
  }

  offset(row: number) {
    let value = row * this.estimate;
    if (!this.#tree || !this.#sizes.size) return value;
    for (let i = row; i > 0; i -= i & -i) value += this.#tree[i];
    return value;
  }

  set(row: number, size: number) {
    const previous = this.#sizes.get(row) ?? this.estimate;
    if (previous === size) return;
    if (size === this.estimate) this.#sizes.delete(row);
    else this.#sizes.set(row, size);
    this.#tree ||= new Float64Array(this.count + 1);
    for (let i = row + 1; i <= this.count; i += i & -i) this.#tree[i] += size - previous;
  }

  // Row containing an offset; the last row also handles offsets beyond the list.
  rowAt(offset: number) {
    if (!this.count || offset <= 0) return 0;
    if (!this.#tree || !this.#sizes.size) return Math.min(this.count - 1, Math.floor(offset / this.estimate));
    let row = 0;
    let accumulated = 0;
    for (let bit = 2 ** Math.floor(Math.log2(this.count)); bit >= 1; bit /= 2) {
      const next = row + bit;
      if (next > this.count) continue;
      const delta = accumulated + this.#tree[next];
      if (next * this.estimate + delta <= offset) {
        row = next;
        accumulated = delta;
      }
    }
    return Math.min(row, this.count - 1);
  }

  window(top: number, height: number) {
    if (!this.count) return { start: 0, end: 0, beforeHeight: 0, afterHeight: 0 };
    const start = this.rowAt(top - height);
    const end = this.rowAt(top + 2 * height) + 1;
    return { start, end, beforeHeight: this.offset(start), afterHeight: this.size - this.offset(end) };
  }
}
