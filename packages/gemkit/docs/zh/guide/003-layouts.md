# 布局

布局包裹所在目录以及嵌套目录中的页面。它是用 `@layout` 标记的 Gem 元素，
在子路由的位置渲染 `<gemkit-outlet>`。

```
src/pages/
  _layout.ts           根布局
  index.ts             /
  blog/
    _layout.ts         包裹 /blog、/blog/hello 等
    index.ts           /blog
    [slug].ts          /blog/:slug
```

## 定义布局

```ts
// src/pages/blog/_layout.ts
@layout()
export default class extends GemElement {
  @template()
  #content = () =>
    html`
      <aside>Categories</aside>
      <article><gemkit-outlet></gemkit-outlet></article>
    `;
}
```

根布局是 `src/pages/_layout.ts`，包裹包括错误页面在内的所有页面。布局本身没有 URL，
通过所在的目录匹配。

在共享布局的页面之间导航时，嵌套布局会被保留。根布局在客户端导航期间保留，
嵌套布局在参数不变时保留。侧边栏、标签页等 UI 不应该在每次导航时重新创建。

## 布局数据

布局可以像页面一样加载数据：

```ts
// src/pages/blog/_layout.ts
@layout({
  load: () => fetch('/api/categories').then((res) => res.json()),
})
export default class extends GemElement {
  @property data?: { name: string }[];

  @template()
  #content = () =>
    html`
      <aside>${this.data?.map(({ name }) => html`<a>${name}</a>`)}</aside>
      <article><gemkit-outlet></gemkit-outlet></article>
    `;
}
```

参数和页面一样是 `{ params, data }`。`params` 只包含布局目录中的段，不包含子路由的部分。
例如 `src/pages/users/[id]/_layout.ts` 中，`/users/:id` 下任何页面的 `params` 都是 `{ id }`。

结果作为 `data` 属性传给布局元素，可以是 JSON 值，规则和页面 `load` 相同。

在子路由之间导航时，如果布局的参数没有改变，布局数据会被复用。提交表单或者 `invalidate()` 后会重新加载，
因为请求可能改变了它依赖的状态，例如当前用户。

布局也可以有同名的 `_layout.server.ts`，它的 `load` 结果作为 `data` 传给 `load`，它的 `actions` 对布局中的页面都有效，见[布局中的 action](./005-actions.md#布局中的-action)。
需要每个请求都执行的权限检查应该使用[请求钩子](../guide/007-request.md)，而不是布局 `load`：
布局 `load` 不会在表单提交和服务端元素中执行，而且客户端导航时它和页面 `load` 并行执行。

## Meta

布局和页面的 `meta` 按键合并，内层覆盖外层。每层的 [JSON-LD](./002-pages.md#json-ld) 单独输出。

```ts
@layout({
  meta: { 'og:site_name': 'My Site' },
  jsonLd: { '@context': 'https://schema.org', '@type': 'Organization', name: 'My Site' },
})
```

## 错误

页面或者布局 `load` 抛出错误时，[错误页面](./001-routing.md#错误页面)渲染在出错路由的位置，
外层布局保留。所以 404 页面中仍然显示布局的导航和页脚。

## 导航进度

客户端导航时需要加载页面的模块和数据，`navigationStore.pending` 表示正在加载，可以在根布局中显示进度条：

```ts
// src/pages/_layout.ts
@layout()
@connectStore(navigationStore)
export default class extends GemElement {
  @template()
  #content = () => html`
    <progress v-if=${navigationStore.pending}></progress>
    <gemkit-outlet></gemkit-outlet>
  `;
}
```

数据已经缓存时加载很快，可以延迟一段时间再显示进度条，避免闪烁。

导航时路径匹配的所有布局和页面并行加载，全部完成后在同一轮中替换，加载期间一直显示原来的布局和页面；
出错时在最外层出错的位置渲染错误页面。

### 当前路由

导航开始时 `history` 就已经更新，布局根据它渲染侧边栏等内容时，加载期间会和原来的页面不一致。
`routeStore` 是当前显示的路由，和布局、页面一起更新：

```ts
@layout()
@connectStore(routeStore)
export default class extends GemElement {
  @template()
  #content = () => html`
    <aside v-if=${routeStore.path !== '/'}>...</aside>
    <gemkit-outlet></gemkit-outlet>
  `;
}
```

## 根布局和 `<gemkit-outlet>`

根布局是可选的。没有根布局时页面直接渲染在根 outlet 中。有根布局时先渲染布局模板，
由 `<gemkit-outlet>` 渲染匹配的子布局或者页面。

布局中只渲染一个 `<gemkit-outlet>`。它通过父元素找到所属布局的路由。

### 滚动容器和视图过渡

渲染页面后 `<gemkit-outlet>` 会立即恢复或重置文档的滚动位置。页面在布局中的某个元素中滚动时，
用 `scrollContainer` 指定这个元素，内层布局的 `<gemkit-outlet>` 没有指定时使用外层的：

```ts
@layout()
export default class extends GemElement {
  #mainRef = createRef<HTMLElement>();

  @template()
  #content = () => html`
    <main ${this.#mainRef}>
      <gemkit-outlet .scrollContainer=${() => this.#mainRef.value}></gemkit-outlet>
    </main>
  `;
}
```

添加 `transition` 属性后，导航中这个 `<gemkit-outlet>` 的内容重新渲染时使用
[视图过渡](https://developer.mozilla.org/docs/Web/API/View_Transition_API)。仅 query 变化时不执行页面视图过渡。一次导航只有一个过渡，
旧的画面是原来的整个页面，新的画面是所有布局和页面渲染后的，布局中根据 `routeStore` 渲染的内容也包括在内。
只想让部分元素产生动画时，使用 CSS 的 `view-transition-name`。
