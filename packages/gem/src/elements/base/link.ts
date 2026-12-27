import {
  adoptedStyle,
  aria,
  attribute,
  boolattribute,
  connectStore,
  effect,
  mounted,
  part,
  property,
  shadow,
  state,
  template,
} from '../../lib/decorators';
import { css, GemElement, html } from '../../lib/element';
import type { RouteOptions } from '../../lib/history';
import { basePathStore, createHistoryParams, getUrlBarPath, history } from '../../lib/history';
import { isServer } from '../../lib/server';
import { absoluteLocation, createPath, matchPath } from '../../lib/utils';
import type { RouteItem } from './route';

function isExternal(path: string) {
  return !path.startsWith('/');
}

const styles = css`
  :host {
    /* link default style */
    cursor: pointer;
    color: blue;
    text-decoration: underline;
  }
  a {
    all: unset;
    display: contents;
  }
  a:visited {
    color: unset;
  }
`;

/**
 * Bug: [can't print `<link>`](https://github.com/mantou132/gem/issues/36)
 */
@connectStore(basePathStore)
@adoptedStyle(styles)
@shadow()
@aria({ focusable: true })
export class GemLinkElement extends GemElement {
  @part static link: string;

  @attribute href: string;
  @attribute target: string;
  @attribute path: string;
  @attribute query: string;
  @attribute hash: string;
  @attribute hint: 'on' | 'off';
  /** Preload route content when point over */
  @boolattribute preload: boolean;

  // 动态路由，根据 route.pattern 和 options.params 计算出 path
  @property route?: RouteItem;
  /**@deprecated */
  @property options?: RouteOptions;
  @property routeOptions?: RouteOptions;
  @property prepare?: () => void | Promise<void>;

  get #routeOptions() {
    return this.routeOptions || this.options;
  }

  get #hint() {
    return this.hint || 'on';
  }

  #onClick = async (e: MouseEvent) => {
    e.preventDefault();

    const locationString = this._getLocationString();

    if (!locationString) return;

    // 外部链接使用 `window.open`
    if (isExternal(locationString)) {
      switch (this.target) {
        case '_self':
          window.location.href = locationString;
          return;
        case '_parent':
          window.parent.location.href = locationString;
          return;
        case '_top':
          window.top!.location.href = locationString;
          return;
        default:
          window.open(locationString);
          return;
      }
    }

    const { path, query, hash } = history.getParams();
    if (path + query + hash === locationString) {
      // 点击当前路由链接时，什么也没做
      return;
    }

    await this.prepare?.();

    if (this.route) {
      history.pushIgnoreCloseHandle(createHistoryParams(this.route, this.#routeOptions));
    } else if (this.href) {
      const url = new URL(locationString, location.origin);
      history.pushIgnoreCloseHandle({
        path: url.pathname,
        query: url.search,
        hash: url.hash,
      });
    } else {
      history.pushIgnoreCloseHandle({
        path: this.path,
        query: this.query,
        hash: this.hash,
      });
    }
  };

  #getHint = () => {
    const locationString = this._getLocationString();
    if (isExternal(locationString)) return locationString;
    const url = new URL(locationString, location.origin);
    url.pathname = getUrlBarPath(url.pathname);
    // 客户端输出完整 URL 便于打印，服务端（尤其是预渲染）的 origin 不可靠，使用根相对路径
    return isServer ? url.pathname + url.search + url.hash : url.toString();
  };

  #preload = () => {
    // 也许是 `getter`
    this.route?.content;
    // 只触发 `getContent` 调用，参数不使用
    this.route?.getContent?.({}, this.shadowRoot!);
  };

  @mounted()
  #init() {
    this.addEventListener('click', this.#onClick);
    this.addEventListener('pointerenter', this.#preload);
  }

  @template()
  #content = () => {
    const href = this.#hint === 'off' ? null : this.#getHint();
    return html`<a part=${GemLinkElement.link} href=${href} tabindex="-1"><slot></slot></a>`;
  };

  /**
   * 如果该元素是外部链接返回 URL，否则返回路径（不包含 basePath）
   */
  _getLocationString() {
    if (this.route) {
      const queryProp = this.#routeOptions?.query || '';
      const hashProp = this.#routeOptions?.hash || '';
      return createPath(this.route.pattern, this.#routeOptions?.params) + queryProp + hashProp;
    } else {
      const url = this.href || this.path + this.query + this.hash;
      const { path, query } = history.getParams();
      if (url.startsWith('#')) {
        return `${path}${query}${url}`;
      } else if (url.startsWith('?')) {
        return `${path}${url}`;
      } else if (url.startsWith('.')) {
        return absoluteLocation(path, url);
      } else {
        return url;
      }
    }
  }
}

@connectStore(history.store)
export class GemActiveLinkElement extends GemLinkElement {
  @attribute pattern: string; // 使用匹配模式设定 active
  @state active: boolean;

  @effect()
  #updateState = () => {
    const { path, query, hash } = history.getParams();
    const isMatchPattern = this.pattern && matchPath(this.pattern, path);
    this.active = !!isMatchPattern || path + query + hash === this._getLocationString();
  };
}
