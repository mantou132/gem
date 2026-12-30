# 导航

在[布局](../guide/003-layouts.md#导航进度)中读取当前路由和导航进度。两个 store 和 `invalidate` 都会自动导入。

## routeStore

```ts
const routeStore: Store<{ path: string; query: QueryString; params: Params }>;
```

当前显示的路由。`path` 不包含语言前缀，`params` 是页面的参数（渲染错误页面时是错误页面的）。
导航时所有布局和页面加载完成后才更新，和它们在同一轮中渲染；服务端渲染时是当前请求的。
布局根据它而不是 `history` 渲染侧边栏等内容，见[布局](../guide/003-layouts.md#当前路由)。

## navigationStore

```ts
const navigationStore: Store<{ pending: boolean }>;
```

客户端导航状态。从开始加载布局或页面到页面加载完成（或者渲染错误页面）时 `pending` 为 `true`，
包括提交表单和 `invalidate()` 后的重新加载。用来显示进度条，见[布局](../guide/003-layouts.md#导航进度)。

## invalidate

```ts
invalidate(): Promise<void>;
```

重新加载当前页面和布局的数据，不刷新页面，页面元素会被复用，例如调用 API 路由修改数据后。
预取的结果和历史缓存不再使用。页面渲染后 resolve，加载出错且没有错误页面时 reject。
