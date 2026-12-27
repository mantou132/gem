import { createPath } from '@mantou/gem/lib/utils';

import type { Params } from './page';

// Regular parameters occupy one path segment. Named wildcards preserve multiple path segments, and Gem uses numbers as wildcard parameter names.
export function createPagePath(route: { pattern: string; rest?: string }, params: Params = {}) {
  const values: Params = {};
  for (const [key, value] of Object.entries(params)) {
    if (key === route.rest) values[0] = value;
    else values[key] = encodeURIComponent(value);
  }
  return createPath(route.pattern, values);
}
