# 工具

Gemkit 自动导入 `htmlTemplate` 和 `revalidatePath`。请从 `@mantou/gemkit` 导入 `sitemap`、`formatTitle` 和类型。

## htmlTemplate

把可信的 HTML 字符串转换成静态 Gem 模板。字符串中没有动态绑定，其中的自定义元素会在服务端渲染，
并在浏览器中水合。`htmlTemplate` 不会过滤 HTML，请只传入可信内容。

```ts
const content = htmlTemplate('<article><h2>Gemkit</h2></article>');
```

## sitemap

在自定义站点地图的 API 路由中返回 XML 格式的 `Response`。从 `@mantou/gemkit` 导入 `sitemap`。
第一个参数是可迭代对象，成员为绝对 URL 字符串或 `SitemapEntry`，第二个参数是可选的 `ResponseInit`。
相同的 URL 只输出一次。

```ts
// src/pages/sitemap.xml.server.ts
import { sitemap } from '@mantou/gemkit';

export const GET = () => sitemap([
  'https://example.com/',
  { url: 'https://example.com/blog', lastmod: '2026-01-01' },
]);
```

`SitemapEntry` 必须包含 `url`，还可以设置 `lastmod`（字符串或 `Date`）、`changefreq` 和 `priority`。
静态托管时可以在[构建时生成站点地图](./001-config.md#sitemap)。

## revalidatePath

```ts
revalidatePath(pathname: string): Promise<void>;
```

在服务端清除页面的 ISR 缓存，下次请求时重新渲染。`pathname` 包含语言前缀。开发时和静态托管时没有缓存。

各平台的缓存清除限制见[部署平台的 ISR 支持](../guide/014-platforms.md#isr)。

## Jsonify

```ts
type Jsonify<T>;
```

`JSON.stringify` 后再解析得到的类型。有 `toJSON` 的值（例如 `Date`）使用它的结果，对象中值为 `undefined`、
函数和 `symbol` 的字段被去掉，数组中的变成 `null`。路由的 `ServerData` 使用它，见[参数类型](../guide/001-routing.md#参数类型)。

## formatTitle

```ts
formatTitle(title: string | undefined, { title, titleTemplate }: TitleOptions): string;
```

使用网站标题和标题模板格式化，和 Gemkit 内部的规则一致。

## TitleOptions

```ts
interface TitleOptions {
  title?: string;
  titleTemplate?: string;
}
```
