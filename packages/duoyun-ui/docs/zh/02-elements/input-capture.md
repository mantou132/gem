# `<dy-input-capture>`

录屏时通过字幕式浮层按时间顺序显示键盘按键序列以及指针操作。保留最近六次按键，最后一次按键后一秒清空序列。连续独立按下同一键会依次显示，长按触发的自动重复事件只延长序列显示时间，不添加新按键。忽略文本编辑输入。

浮层默认位于底部中央，在窄视口自动换行；提供 `container`、`kbd` 和 `pointer` CSS part 供应用自定义样式。

## Example

<gbp-example
  name="dy-input-capture"
  src="https://esm.sh/duoyun-ui/elements/input-capture">Try click or keypress</gbp-example>

## API

<gbp-api src="/src/elements/input-capture.ts"></gbp-api>
