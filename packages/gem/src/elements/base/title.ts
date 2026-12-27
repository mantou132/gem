/**
 * Title displayed at:
 *
 * - Desktop tab's title
 * - Mobile app bar's title
 *
 * Modify title: the title from titleStore has higher priority, for example, the dialog title added via history
 *
 * - `<gem-route>` automatically sets `route.title` when matching a route.
 * - When modifying the path (query parameter), set `history`'s `title` to empty by default, and temporarily set the title in the Modal.
 * - After data acquisition, manually invoke `Title.setTitle`.
 * - Sets `<gem-title>` as the default value
 */

import { attribute, boolattribute, effect, mounted, shadow, template } from '../../lib/decorators';
import { titleStore } from '../../lib/history';
import { GemElement, html } from '../../lib/reactive';
import { connect } from '../../lib/store';

// Avoid intermediate state titles during redirection
let timer: ReturnType<typeof setTimeout> | number = 0;
const setTitle = (documentTitle: string) => {
  clearTimeout(timer);
  timer = setTimeout(() => (document.title = documentTitle));
};

function setDocumentTitle(defaultTitle?: string | null, prefix = '', suffix = '') {
  const title = titleStore.title || defaultTitle;
  if (title && title !== titleStore.defaultTitle) {
    setTitle(prefix + (GemTitleElement.title = title) + suffix);
  } else {
    setTitle((GemTitleElement.title = titleStore.defaultTitle));
  }
}

@shadow()
export class GemTitleElement extends GemElement {
  @attribute prefix: string;
  @attribute suffix: string;
  @boolattribute inert: boolean;

  // Current title without suffix
  static title = document.title;

  static setTitle(title: string) {
    titleStore({ title });
  }

  @effect((i) => [i.inert])
  #connectStore = () => !this.inert && connect(titleStore, this.update);

  #ob = new MutationObserver(() => this.update());

  @mounted()
  #obTextContent = () => {
    this.#ob.observe(this, { characterData: true, childList: true, subtree: true });
  };

  @template()
  #content = () => {
    // When multiple <gem-title> elements are present, the final document.title is determined by rendering order.
    setDocumentTitle(this.textContent?.trim(), this.prefix, this.suffix);
    return html`${GemTitleElement.title}`;
  };
}
