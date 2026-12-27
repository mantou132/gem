// Shared between server and client

export const LIT_PART_END = '/lit';
export const LIT_PART_START_RE = /\?lit\$(\d+)\$/;
// SSR output's hidden branch with value being the original `style`
export const SSR_HIDDEN = 'ssr-hidden';
// SSR output styles in the light DOM are ignored during hydration.
export const SSR_STYLE = 'ssr-style';
// SSR output element CSS states, with `:state()` in styles matching the attribute, restored during hydration
export const SSR_CSS_STATES = 'ssr-css-states';
export const V_IF = 'v-if';
export const V_ELSE_IF = 'v-else-if';
export const V_ELSE = 'v-else';
// SSR output's store value, key is the store's key
export const STORES_SCRIPT_ID = 'gem-ssr-stores';
// SSR outputs server-only elements and delayed view elements. The client uses these to determine that server-rendered content is already present.
export const SSR_SERVER = 'ssr-server';
// SSR-rendered elements have their properties set by the parent template and are rendered only after the parent template has completed property assignment during hydration.
// Restore child properties from JSON before mounting children of server-only elements.
export const SSR_PROPS = 'ssr-props';
