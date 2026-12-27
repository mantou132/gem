import { render } from '@mantou/gem';

// Create a global data object
const store = createStore({
  a: 1,
});

// Define custom elements
@customElement('app-root')
@connectStore(store)
export class HelloWorld extends GemElement {
  #clickHandle = () => {
    store({ a: ++store.a });
  };

  @template()
  #render = () => {
    return html`
      <button @click=${this.#clickHandle}>Hello, World</button>
      <div>store.a: ${store.a}</div>
    `;
  };
}

render(
  html`
    <gem-examples-layout>
      <app-root></app-root>
    </gem-examples-layout>
  `,
  document.body,
);
