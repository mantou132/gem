# `<dy-input-capture>`

Shows keyboard presses and pointer interaction in a compact non-interactive overlay for screen recordings. Held keys have a bright keycap, and released labels remain visible for one second by default so short taps are readable in a video. Set the `releaseDelay` property (milliseconds) to customize this duration. Up to eight released labels remain visible; held keys are not limited. Text editing input is not captured.

## Example

<gbp-example
  name="dy-input-capture"
  src="https://esm.sh/duoyun-ui/elements/input-capture">Try click or keypress</gbp-example>

## External input

Set `keys` to the labels of currently pressed actions to show an application's own input (such as controller buttons) rather than raw keyboard events. Assign a new array when the pressed actions change. Use an empty array when no actions are pressed; set `keys` to `undefined` to resume keyboard capture.

```ts
capture.keys = ['↑', 'A'];
capture.pointerDisabled = true;
// Release the direction button.
capture.keys = ['A'];
```

The overlay ignores pointer events and exposes the `container`, `kbd`, `pressed` (only held keys, in addition to `kbd`), and `pointer` CSS parts for application styling. The default overlay is centered at the bottom and wraps labels on narrow viewports.

## API

<gbp-api src="/src/elements/input-capture.ts"></gbp-api>
