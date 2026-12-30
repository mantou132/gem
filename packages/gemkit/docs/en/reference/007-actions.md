# Form actions

Export [`actions`](./005-server-modules.md#actions) from the server module, then bind the form with [`formActions`](#formactions).
Gemkit auto-imports these helpers except `formDataToObject`, which you import from `@mantou/gemkit`.

## action

```ts
action(
  schema: StandardSchemaV1,
  handler: (ctx: ServerContext<P>, input: Output) => R,
): (ctx: ServerContext<P>) => Promise<Awaited<R> | ActionFailure<{ issues: readonly SchemaIssue[] }>>;
```

Validates and converts the input of a form action with a [Standard Schema](https://standardschema.dev): the object
converted from `request.formData()` (see [`formDataToObject`](#formdatatoobject)). Returns `fail(400, { issues })` when
validation fails. See [Form actions](../guide/005-actions.md#validate-input).

## formDataToObject

```ts
formDataToObject(form: FormData): Record<string, FormDataEntryValue | FormDataEntryValue[]>;
```

Converts form data to an object. Fields with the same name are arrays, fields ending with `[]` (such as `tags[]`)
are always arrays and their names don't include `[]`.

## fail

```ts
fail<T>(status: number, data?: T): ActionFailure<T>;
```

Returned from `actions` when the action does not succeed, for example when form validation fails. Without
JavaScript there is no redirect: the current page is rendered with `status` and the result is kept in
[`actionStore`](#actionstore). With `submitAction` the data is not reloaded and the result is `{ type: 'failure', status, data }`. See
[Form actions](../guide/005-actions.md#failures).

## submitAction

```ts
submitAction(form: HTMLFormElement, submitter?: HTMLElement | null): Promise<ActionResult>;
```

Submits the form without a page reload and returns the action result (see [`ActionResult`](#actionresult)). On success,
reloads the current page data. On `fail`, does not reload. Successful and `fail` results are also kept in
[`actionStore`](#actionstore).
On redirect, navigates on the client. On error, renders the error page. It resolves after the page is
rendered. The form has `aria-busy` during the request. It throws when the request itself fails, or when loading
fails and there is no error page.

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

Creates rest properties for forms from the type of `actions` (the generated `FormActions` of the route, or
`typeof actions`). `login(callback)` returns
`method`, `action` and an `onsubmit` that calls [`submitAction`](#submitaction); `action` keeps the query parameters
of the current page. The callback receives the action result and the form. `ActionResultOf<F>` is an `ActionResult`
whose successful result and `fail` `data` are the return types of the action after JSON conversion.
`login.result` is the last successful or `fail` result of `login`, read from [`actionStore`](#actionstore), so the
element needs `@connectStore(actionStore)`. See [Form actions](../guide/005-actions.md#submit-from-the-page).

## ActionResult

```ts
type ActionResult<S = unknown, F = unknown> =
  | { type: 'success'; status: 200; data: S }
  | { type: 'failure'; status: number; data: F }
  | { type: 'redirect'; location: string }
  | { type: 'error'; error: ErrorData & { tag: string } };
```

Check `result.type` in a [form callback](../guide/005-actions.md#submit-from-the-page) to distinguish the four outcomes.
`ActionResultOf<F>` infers both data types from the action function `F`.

## actionStore

```ts
const actionStore: Store<{
  name?: string;
  result?: Extract<ActionResult, { type: 'success' | 'failure' }>;
}>;
```

The result of the last form submission, usually read from the `result` of an action from `formActions`. `name` is
the action name and `result` is the successful or `fail` result. Without JavaScript the result of `fail` is set before server rendering and synced
to the client, so the page can show errors; it is also set after `submitAction`, and cleared when navigating to
another page. A successful native submission redirects back to the page, so the store is empty then.
