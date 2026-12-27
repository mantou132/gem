/** Range of lines, e.g. `2-3,-4--6,author-license`, supports negative numbers (counting from end) and string matching, returns merged `[start, end]` ranges, 1-indexed */
export function getRanges(str: string, lines: string[]) {
  const len = lines.length;
  const findLineNumber = (s: string, start = 1) => {
    if (!s.trim()) return 0;
    return lines.findIndex((line, index) => index >= start - 1 && line.includes(s)) + 1;
  };
  const ranges = str.split(',').map((range) => {
    // Second can be omitted, first cannot; 0 is meaningless. Number parsing ignores whitespace. Character matching includes whitespace.
    // 3-4
    // 2 => 2-2
    // 2-2 => 2-2 // When searching with strings, end is greater than start
    // 2- => 2-max
    // -2 => (-2)-(-2)
    // -2- => (-2)-max
    // 2--2 => 2-(-2)
    // -3--2 => (-3)-(-2)
    const [startStr, endStr = startStr] = range.split(/(?<!-|^)-/);
    const start = Number(startStr) || findLineNumber(startStr) || 1;
    // If character matching is used, the input is considered to have a strict order, so the search ends after start.
    const end = Number(endStr) || findLineNumber(endStr, endStr === startStr ? start : start + 1) || -1;
    // Including both start and end
    return [start < 0 ? len + start + 1 : start, end < 0 ? len + end + 1 : end || len].sort((a, b) => a - b);
  });
  const result: number[][] = [];
  ranges
    .sort((a, b) => a[0] - b[0])
    .forEach((range, index, arr) => {
      const prev = arr[index - 1];
      // Merge into the previous range when consecutive.
      if (prev && prev[1] + 1 === range[0]) {
        prev[1] = range[1];
      } else {
        result.push(range);
      }
    });
  return result;
}

/** Extract content and line numbers for each section within a range */
export function getParts(lines: string[], ranges: number[][]) {
  const lineNumbersParts = Array.from<unknown, number[]>(ranges, () => []);
  const parts = ranges.map(([start, end], index) => {
    return Array.from({ length: end - start + 1 }, (_, i) => {
      const j = start + i - 1;
      lineNumbersParts[index].push(j + 1);
      return lines[j];
    }).join('\n');
  });
  return { parts, lineNumbersParts };
}
