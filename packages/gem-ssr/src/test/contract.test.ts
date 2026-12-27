import '../lib/shim';

import test from 'node:test';

import {
  adoptedStyle,
  attribute,
  connectStore,
  createState,
  createStore,
  css,
  customElement,
  GemElement,
  html,
  property,
  shadow,
  template,
} from '@mantou/gem';

import { t } from './utils';

// ---------------------------------------------------------------------------
// Accessibility element definitions
// ---------------------------------------------------------------------------

// Inner shadow element used for nesting
@customElement('contract-inner')
@shadow()
export class ContractInnerElement extends GemElement {
  @attribute label: string;

  render = () => {
    return html`<span class="inner">${this.label}</span>`;
  };
}

@customElement('contract-other')
export class ContractOtherElement extends GemElement {
  render = () => {
    return html`${1} 2 ${3}`;
  };
}

// Outer light element used for nesting, containing contract-inner
const outerStyle = css`
  :scope {
    display: block;
  }
`;

@customElement('contract-outer')
@adoptedStyle(outerStyle)
export class ContractOuterElement extends GemElement {
  @attribute title: string;
  @property items?: string[];

  #state = createState({ count: 0 });

  @template()
  #render = () => {
    return html`
      <h1>${this.title}</h1>
      ${html`<contract-other></contract-other>`}
      <contract-inner label=${this.title}></contract-inner>
      <ul>
        ${(this.items ?? []).map((item) => html`<li>${item}</li>`)}
      </ul>
      <p>count: ${this.#state.count}'s</p>
    `;
  };
}

// Store-connected element
const contractStore = createStore({ value: 'store-val' });

@customElement('contract-store')
@connectStore(contractStore)
export class ContractStoreElement extends GemElement {
  @template()
  #render = () => {
    return html`<span>${contractStore.value}</span>`;
  };
}

// ---------------------------------------------------------------------------
// 1. Base ChildPart marker
// ---------------------------------------------------------------------------

test('primitive ChildPart: wraps text bindings in lit-part comments', async ({ assert: { snapshot } }) => {
  snapshot(await t(html`<span>${'hello'}</span>`));
});

test('primitive ChildPart: renders text values', async ({ assert: { snapshot } }) => {
  snapshot(await t(html`<span>a${'b'}c</span>`));
});

test('primitive ChildPart: renders numeric values', async ({ assert: { snapshot } }) => {
  snapshot(await t(html`<span>${42}</span>`));
});

test('primitive ChildPart: gives adjacent bindings separate markers', async ({ assert: { snapshot } }) => {
  snapshot(await t(html`<div>${'first'}<hr />${'second'}</div>`));
});

test('primitive ChildPart: preserves empty boundaries for null and undefined', async ({ assert: { snapshot } }) => {
  snapshot(await t(html`<div>${null}${undefined}</div>`));
});

// ---------------------------------------------------------------------------
// 2. Nested templates / Sub TemplateResult
// ---------------------------------------------------------------------------

test('nested TemplateResult: marks child templates with lit-part comments', async ({ assert: { snapshot } }) => {
  const inner = html`<em>${'world'}</em>`;
  snapshot(await t(html`<div>${inner}</div>`));
});

test('nested TemplateResult: preserves three levels of nesting', async ({ assert: { snapshot } }) => {
  const c = html`<b>${'c'}</b>`;
  const b = html`<i>${c}</i>`;
  snapshot(await t(html`<div>${b}</div>`));
});

// ---------------------------------------------------------------------------
// 3. List (iterable)
// ---------------------------------------------------------------------------

test('iterable ChildPart: marks each array item with lit-part comments', async ({ assert: { snapshot } }) => {
  const items = ['a', 'b', 'c'];
  snapshot(await t(html`<ul>${items.map((i) => html`<li>${i}</li>`)}</ul>`));
});

test('iterable ChildPart: preserves the boundaries of an empty array', async ({ assert: { snapshot } }) => {
  snapshot(await t(html`<ul>${([] as string[]).map((i) => html`<li>${i}</li>`)}</ul>`));
});

// ---------------------------------------------------------------------------
// 4. AttributePart / PropertyPart tag
// ---------------------------------------------------------------------------

test('AttributePart: marks elements with dynamic attributes using data-lit-bound', async ({ assert: { snapshot } }) => {
  snapshot(await t(html`<div title=${'hello'} class="static"></div>`));
});

test('AttributePart: renders multiple dynamic attributes', async ({ assert: { snapshot } }) => {
  snapshot(await t(html`<input type="text" .value=${'val'} ?disabled=${false} />`));
});

// ---------------------------------------------------------------------------
// 5. Internal markup within the Shadow DOM
// ---------------------------------------------------------------------------

test('shadow DOM: places lit-part comments inside the shadow root template', async ({ assert: { snapshot } }) => {
  snapshot(await t(html`<contract-inner label="test"></contract-inner>`));
});

// ---------------------------------------------------------------------------
// 6. Light DOM Custom Elements (contract-outer)
// ---------------------------------------------------------------------------

test('light DOM: wraps rendered content in lit-part comments', async ({ assert: { snapshot } }) => {
  snapshot(await t(html`<contract-outer title="hello" .items=${['x', 'y']}></contract-outer>`));
});

// ---------------------------------------------------------------------------
// 7. Nested custom elements (outer contains inner shadow)
// ---------------------------------------------------------------------------

test('nested custom elements: marks both the outer light DOM and the inner shadow DOM', async ({
  assert: { snapshot },
}) => {
  snapshot(await t(html`<contract-outer title="nested" .items=${['a', 'b']}></contract-outer>`));
});

// ---------------------------------------------------------------------------
// 8. connectStore element
// ---------------------------------------------------------------------------

test('connectStore: wraps store bindings in lit-part comments', async ({ assert: { snapshot } }) => {
  snapshot(await t(html`<contract-store></contract-store>`));
});

// ---------------------------------------------------------------------------
// 9. Top-level renderToString wrapper
// ---------------------------------------------------------------------------

test('root template: wraps the entire output in lit-part comments', async ({ assert: { snapshot } }) => {
  snapshot(await t(html`<span>root</span>`));
});
