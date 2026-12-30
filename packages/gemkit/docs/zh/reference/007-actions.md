# 表单 actions

在服务端模块中导出 [`actions`](./005-server-modules.md#actions)，在页面中用 [`formActions`](#formactions) 绑定表单。
请从 `@mantou/gemkit` 导入 `formDataToObject`，本页其他函数和 store 会自动导入。

## action

```ts
action(
  schema: StandardSchemaV1,
  handler: (ctx: ServerContext<P>, input: Output) => R,
): (ctx: ServerContext<P>) => Promise<Awaited<R> | ActionFailure<{ issues: readonly SchemaIssue[] }>>;
```

使用 [Standard Schema](https://standardschema.dev) 校验和转换表单 action 的输入（`request.formData()` 转换成的对象，
见 [`formDataToObject`](#formdatatoobject)），失败时返回 `fail(400, { issues })`。见[表单 actions](../guide/005-actions.md#校验输入)。

## formDataToObject

```ts
formDataToObject(form: FormData): Record<string, FormDataEntryValue | FormDataEntryValue[]>;
```

表单数据转换成对象。同名的字段是数组，以 `[]` 结尾的字段（例如 `tags[]`）总是数组，字段名不包括 `[]`。

## fail

```ts
fail<T>(status: number, data?: T): ActionFailure<T>;
```

在 `actions` 中返回，表示 action 没有成功，例如表单校验失败。没有 JavaScript 时不跳转，使用 `status`
渲染当前页面，结果保存在 [`actionStore`](#actionstore) 中；`submitAction` 提交时不重新加载数据，结果是 `{ type: 'failure', status, data }`。
见[表单 actions](../guide/005-actions.md#失败的结果)。

## submitAction

```ts
submitAction(form: HTMLFormElement, submitter?: HTMLElement | null): Promise<ActionResult>;
```

不刷新页面提交表单，返回 action 的结果（见 [`ActionResult`](#actionresult)）。成功时重新加载当前页面的数据，`fail` 时不重新加载，
成功和 `fail` 的结果同时保存在 [`actionStore`](#actionstore) 中。跳转时客户端导航，
出错时渲染错误页面。页面渲染后 resolve。请求期间表单有 `aria-busy` 属性。请求本身失败，
或者加载出错且没有错误页面时抛出错误。

## formActions

```ts
formActions<A>(): FormActions<A>;

type FormActions<A> = { [K in keyof A & string]: FormAction<A[K]> };

interface FormAction<F> {
  (callback?: (result: ActionResultOf<F>, form: HTMLFormElement) => void): {
    method: 'post';
    action: string;
    onsubmit: (evt: SubmitEvent) => void;
  };
  readonly result: Extract<ActionResultOf<F>, { type: 'success' | 'failure' }> | undefined;
}
```

使用 `actions` 的类型（路由生成的 `FormActions`，或者 `typeof actions`）创建表单的剩余属性，`login(callback)` 返回 `method`、`action`
和调用 [`submitAction`](#submitaction) 的 `onsubmit`，`action` 保留当前页面的查询参数。
回调的参数是 action 的结果和表单，`ActionResultOf<F>` 是 `ActionResult`，成功的结果和 `fail` 的 `data` 是 action 的返回类型转换成 JSON 后的类型。
`login.result` 是 `login` 最后一次成功或者 `fail` 的结果，从 [`actionStore`](#actionstore) 读取，元素需要 `@connectStore(actionStore)`。
见[表单 actions](../guide/005-actions.md#在页面中提交)。

## ActionResult

```ts
type ActionResult<S = unknown, F = unknown> =
  | { type: 'success'; status: 200; data: S }
  | { type: 'failure'; status: number; data: F }
  | { type: 'redirect'; location: string }
  | { type: 'error'; error: ErrorData & { tag: string } };
```

在[表单回调](../guide/005-actions.md#在页面中提交)中通过 `result.type` 区分四种结果。
`ActionResultOf<F>` 根据 action 函数 `F` 推导成功和失败时的数据类型。

## actionStore

```ts
const actionStore: Store<{
  name?: string;
  result?: Extract<ActionResult, { type: 'success' | 'failure' }>;
}>;
```

最后一次表单提交的结果，一般通过 `formActions` 中 action 的 `result` 读取。`name` 是 action 的名称，`result` 是成功或者 `fail` 的结果。
没有 JavaScript 时 `fail` 的结果在服务端渲染前设置并同步到客户端，所以页面可以显示错误；`submitAction` 提交后也会设置，
导航到其他页面时清空。原生表单提交成功时跳转回页面，结果为空。
