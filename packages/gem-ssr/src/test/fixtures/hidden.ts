import { html } from '@mantou/gem';

// Only the template. Client-side does not import service-side element definitions.
export const hiddenServerElement = (show: boolean) =>
  html`<div><app-server-element v-if=${show} text="a"></app-server-element><p v-else>else</p></div>`;
