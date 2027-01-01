# `<dy-input-capture>`

Shows keyboard presses and pointer interaction in a small, non-interactive overlay for screen recordings. Held keys are highlighted, and released keys remain visible for a moment so short taps are readable in a video. Text editing input is not captured.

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

The overlay ignores pointer events and exposes the `container`, `kbd`, and `pointer` CSS parts for styling.

## API

<gbp-api src="/src/elements/input-capture.ts"></gbp-api>
