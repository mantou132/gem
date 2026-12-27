// Shared between server and client

type DirectiveResult = {
  _$litDirective$: new (partInfo: object) => { render(...values: unknown[]): unknown };
  values: unknown[];
};

export const childPartInfo = { type: 2 };

const isDirectiveResult = (value: unknown): value is DirectiveResult =>
  !!value && typeof value === 'object' && '_$litDirective$' in value;

/** Resolve a directive value via `render` during SSR and hydration, e.g., the template inside `keyed`. */
export function resolveDirective(value: unknown, partInfo: object): unknown {
  if (!isDirectiveResult(value)) return value;
  const directive = new value._$litDirective$(partInfo);
  return resolveDirective(directive.render(...value.values), partInfo);
}
