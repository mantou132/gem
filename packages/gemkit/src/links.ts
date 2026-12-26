import { createPath } from '@mantou/gem/lib/utils';

import type { Params } from './page';

// 普通参数占一个路径段，命名通配符保留多段路径，Gem 使用数字作为通配符的参数名。
export function createPagePath(route: { pattern: string; rest?: string }, params: Params = {}) {
  const values: Params = {};
  for (const [key, value] of Object.entries(params)) {
    if (key === route.rest) values[0] = value;
    else values[key] = encodeURIComponent(value);
  }
  return createPath(route.pattern, values);
}
