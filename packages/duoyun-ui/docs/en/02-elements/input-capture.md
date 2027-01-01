# `<dy-input-capture>`

Shows a chronological keyboard sequence and pointer interaction in a non-interactive caption-like overlay for screen recordings. The six most recent keypresses remain visible until one second after the latest keypress. Distinct repeated taps are shown; operating-system auto-repeat keeps the existing sequence visible without adding a label. Text editing input is ignored.

The overlay is centered at the bottom and wraps labels on narrow viewports. The `container`, `kbd`, and `pointer` CSS parts can be styled by applications.

## Example

<gbp-example
  name="dy-input-capture"
  src="https://esm.sh/duoyun-ui/elements/input-capture">Try click or keypress</gbp-example>

## API

<gbp-api src="/src/elements/input-capture.ts"></gbp-api>
