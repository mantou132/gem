import { history } from '@mantou/gem';
import { GemLinkElement } from '@mantou/gem/elements/link';

import { prefetchServerData } from './cache';
import { trimTrailingSlash } from './constants';
import { prefetchElements } from './elements';
import { needServerData } from './navigation';
import { matchPage, matchRoutes } from './route';

/**
 * 预取路径（不包含语言前缀）的 layout 和页面模块、服务端数据和纯服务端元素
 *
 * 和导航时一样复用已显示的 layout 的数据，只有它的服务端数据时不需要请求
 */
function prefetch(path: string, search: string) {
  const routes = matchRoutes(path);
  for (const { info } of routes) info.load();
  if (needServerData(routes)) prefetchServerData(path, search);
  prefetchElements(path, search);
}

/** 将同源原生 `<a>` 解析成不包含语言前缀的路由目标，非页面链接（如静态资源、跨语言切换）返回 `undefined` */
function getAnchorTarget(anchor: HTMLAnchorElement) {
  if (!anchor.hasAttribute('href') || anchor.hasAttribute('download') || anchor.hasAttribute('data-reload')) return;
  if (anchor.target && anchor.target !== '_self') return;
  if (anchor.relList?.contains('external')) return;
  const url = new URL(anchor.href, location.href);
  if (url.origin !== location.origin) return;
  const { basePath } = history;
  if (basePath && url.pathname !== basePath && !url.pathname.startsWith(`${basePath}/`)) return;
  const path = trimTrailingSlash(url.pathname.slice(basePath.length) || '/');
  if (!matchPage(path)) return;
  return { path, search: url.search, hash: url.hash };
}

// 指向站内页面的链接（支持 `<gem-link>` 和原生 `<a>`），返回不包含语言前缀的路径
function getLinkTarget(event: Event) {
  const composed = event.composedPath();
  const link = composed.find((node) => node instanceof GemLinkElement);
  if (link) {
    if (link.target === '_blank') return;
    const url = new URL(link._getLocationString(), location.href);
    if (url.origin !== location.origin) return;
    return { path: trimTrailingSlash(url.pathname), search: url.search, hash: url.hash, isGemLink: true };
  }
  const anchor = composed.find((node) => node instanceof HTMLAnchorElement);
  if (!anchor) return;
  const target = getAnchorTarget(anchor);
  return target && { ...target, isGemLink: false };
}

/** 链接 hover / focus 时预取，并拦截站内原生 `<a>` 点击执行客户端导航 */
export function startPrefetch() {
  const onIntent = (event: Event) => {
    const target = getLinkTarget(event);
    const { path } = history.getParams();
    if (target && target.path + target.search !== path + location.search) {
      prefetch(target.path, target.search);
    }
  };
  const onClick = (event: MouseEvent) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const target = getLinkTarget(event);
    if (!target || target.isGemLink) return;
    const { path } = history.getParams();
    // 同一页面的锚点跳转交给浏览器原生滚动
    if (target.path === path && target.search === location.search && target.hash) return;
    event.preventDefault();
    if (target.path + target.search + target.hash === path + location.search + location.hash) return;
    history.push({ path: target.path, query: target.search, hash: target.hash });
  };
  document.addEventListener('pointerover', onIntent);
  document.addEventListener('focusin', onIntent);
  document.addEventListener('click', onClick);
}
