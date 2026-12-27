import { addListener, render } from '@mantou/gem';

const articleStyle = css`
  :host {
    display: block;
    margin-top: 100px;
  }
  div {
    height: 1000px;
  }
`;

@adoptedStyle(articleStyle)
@customElement('app-article')
@shadow()
class _Article extends GemElement {
  #checkHash = () => {
    if (this.id === location.hash.substr(1)) {
      this.scrollIntoView();
    }
  };

  @mounted()
  #init = () => {
    // Refreshing the browser on the current page will preserve the scroll position.
    // Open a new window to test hash-linked URLs
    this.#checkHash();
    return addListener(window, 'hashchange', this.#checkHash);
  };

  @template()
  #render = () => {
    return html`<div><slot></slot></div>`;
  };
}

@customElement('app-root')
class _App extends GemElement {
  @template()
  #render = () => {
    return html`
      <a href="#article-1">${'<a href="#article-1">'}</a>
      <a href="#article-2">${'<a href="#article-2">'}</a>
      <gem-link path="/" hash="#article-1"><button>go #article-1</button></gem-link>
      <gem-link path="/" hash="#article-2"><button>go #article-2</button></gem-link>
      <app-article id="article-1">article-1</app-article>
      <app-article id="article-2">article-2</app-article>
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
