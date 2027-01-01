# `<dy-input-capture>`

在录屏时通过紧凑浮层显示键盘按键与指针操作。按住的按键高亮，松开后默认保留 1 秒，方便视频中看清快速按键。可以通过 `releaseDelay`（毫秒）调整保留时间。最多保留 8 个已松开的按键，不限制按住的按键。不捕获文本编辑输入。

## Example

<gbp-example
  name="dy-input-capture"
  src="https://esm.sh/duoyun-ui/elements/input-capture">Try click or keypress</gbp-example>

## 外部输入

将 `keys` 设置为当前按住的操作名称，可以显示应用自身的输入（例如手柄按键），而不是原始键盘事件。操作变化时赋值新数组；没有按键时传入空数组，设为 `undefined` 则恢复键盘捕获。

```ts
capture.keys = ['↑', 'A'];
capture.pointerDisabled = true;
// 松开方向键。
capture.keys = ['A'];
```

浮层不拦截指针事件，并提供 `container`、`kbd`、`pressed`（仅按住的按键，且同时包含 `kbd`）和 `pointer` CSS part 供自定义样式。默认浮层位于底部中央，在窄视口自动换行。

## API

<gbp-api src="/src/elements/input-capture.ts"></gbp-api>
