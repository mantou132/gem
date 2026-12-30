# 静态托管

把 `dist/web` 部署到静态托管，例如 Netlify、Cloudflare Pages，或者带 CDN 的对象存储。
- 路由是包含 `index.html` 的目录，不需要 SPA 重写。
- 没有匹配的路径使用生成的 `404.html`，大多数静态托管会自动这样做。
- `/static/` 下带 hash 的文件（以及其他不会变化的资源）可以长期缓存。HTML 和数据文件不要使用同样的规则，
  这样部署后能立即看到新内容。
- 跳转写成 `<meta http-equiv="refresh">` 页面，客户端导航时从数据文件的 `redirect` 字段读取。
- `prerender = false` 的页面、设置了 `revalidate` 的页面、API 路由和表单 `actions` 不可用。
- 按需渲染的服务端元素不可用，只有预渲染时收集到 `__elements.json` 的 HTML 可以使用。

静态托管忽略查询参数，总是返回同一个文件。页面的 `load` 读取 `url.searchParams` 时需要服务器。
`gemkit start` 会渲染带查询参数的请求，而不使用预渲染的文件。

没有服务端模块的页面首次加载时使用文档中输出的数据，客户端导航时使用本地数据，所以完全可以部署到静态托管。

## 单页应用

根布局导出 [`ssr = false`](./010-rendering.md#只在客户端渲染) 时，构建会输出 `dist/web/200.html`，
所有路径都可以使用它，由客户端渲染：
- Surge 等会自动使用 `200.html`；`404.html` 的内容相同，GitHub Pages 等使用 `404.html` 也能显示页面（状态码是 404）。
- Netlify 在 `public/_redirects`（构建时复制到 `dist/web`）中添加 `/* /200.html 200`，Cloudflare 设置 `"not_found_handling": "single-page-application"`
  时使用的是 `index.html`，即预渲染的首页。
- Tauri 等 WebView 加载部署后的地址，或者把 `dist/web` 作为前端资源目录（入口是预渲染的 `index.html`）。

没有预渲染的路径的服务端 `load`、`actions`、API 路由和纯服务端元素仍然需要服务器，单页应用中纯服务端元素都需要按需渲染。

## 部分页面只在客户端渲染

根布局以外的页面或者布局导出 `ssr = false` 时，其中的动态路径（例如 `/room/[id]`）通常没有预渲染。
构建会输出外壳页面 `dist/web/200.html`，其中只有 HTML 模板和空的 outlet，所有路由都由客户端渲染，
任何路径都可以使用它。把这些路径重写到它：
- Netlify、Cloudflare Pages 在 `public/_redirects` 中添加 `/room/* /200.html 200`。
- 只重写只在客户端渲染的路径，不要使用 `/*`，否则不存在的路径返回状态码 200，而不是 `404.html`。
