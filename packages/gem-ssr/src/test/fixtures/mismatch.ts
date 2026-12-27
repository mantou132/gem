import { customElement, GemElement, html, template } from '@mantou/gem';
import { isServer } from '@mantou/gem/lib/server';

// Server and client render different templates, e.g., relying on browser environment
@customElement('app-mismatch')
export class DemoMismatchElement extends GemElement {
  @template()
  #render = () =>
    html`<div>${isServer ? html`<p>${'server'}</p>` : html`<ul><li>${'client'}</li><li>${'b'}</li></ul>`}</div>`;
}

export const mismatch = () => html`<app-mismatch></app-mismatch>`;
