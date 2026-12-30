import { adoptedStyle, css, effect, GemElement, history, html, memo, property, template } from '@mantou/gem';
import { mediaQuery } from '@mantou/gem/helper/mediaquery';
import { htmlTemplate, page } from '@mantou/gemkit';

import { i18n } from '$gemkit/i18n';
import { trackPageView } from '../lib/ga';
import { icons } from '../lib/icons';
import { markdownStyle } from '../lib/markdown-style';
import { getPathState, isGitLab } from '../lib/site';
import { primaryTextColor, theme } from '../lib/theme';
import type { Doc, Home } from '../lib/types';
import { bookStore } from '../plugin';

// Plugins used in the document. Server-only elements are not bundled into the client.
import '../elements/code';
import '../elements/code-group';
import '../elements/content';
import '../elements/example';
import '../elements/import';
import '../elements/sandpack';
import '../elements/toc';

const style = css`
  :scope {
    display: grid;
    grid-template-columns: minmax(0, ${theme.maxMainWidth}) 14rem;
    justify-content: center;
    gap: 3rem;
  }
  a,
  gem-link {
    color: inherit;
    text-decoration: none;
  }
  svg {
    width: 1.2em;
    height: 1.2em;
    flex-shrink: 0;
  }
  .toc {
    position: sticky;
    top: calc(${theme.headerHeight} + 2.5rem);
    align-self: start;
    max-height: calc(100vh - ${theme.headerHeight} - 5rem);
    overflow: auto;
    scrollbar-width: thin;
  }
  .old-version {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    margin-bottom: 2rem;
    padding: 0.75rem 1rem;
    font-size: 0.875rem;
    border-radius: ${theme.normalRound};
    background: rgb(from ${theme.primaryColor} r g b / 0.1);
    gem-link {
      color: ${primaryTextColor};
      font-weight: 500;
    }
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 1rem;
    margin-top: 4rem;
    font-size: 0.875rem;
    color: rgb(from ${theme.textColor} r g b / 0.6);
    a:hover {
      color: ${theme.textColor};
    }
  }
  .edit,
  .updated {
    display: flex;
    align-items: center;
    gap: 0.5em;
  }
  .pager {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1rem;
    margin-top: 2rem;
    padding-top: 2rem;
    border-top: 1px solid ${theme.borderColor};
  }
  .pager-link {
    display: flex;
    align-items: center;
    gap: 1.5rem;
    padding: 1.25rem 1.75rem;
    line-height: 1.5;
    font-weight: 500;
    color: ${primaryTextColor};
    border: 1px solid ${theme.borderColor};
    border-radius: ${theme.normalRound};
    transition: border-color 0.2s;
    &:hover {
      border-color: ${primaryTextColor};
    }
    span {
      transition: transform 0.15s ease;
    }
  }
  .prev:hover .arrow,
  .next:hover .title {
    transform: translateX(-0.25rem);
  }
  .prev:hover .title,
  .next:hover .arrow {
    transform: translateX(0.25rem);
  }
  .next {
    grid-column: 2;
    flex-direction: row-reverse;
    text-align: end;
  }
  /* Homepage mode in the homepage */
  :scope:has(.hero, .features) {
    display: block;
    max-width: calc(${theme.sidebarWidth} + ${theme.maxMainWidth});
    margin-inline: auto;
  }
  /* Text on the left, logo on the right. On narrow screens, logo at the top and centered. */
  .hero {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 2rem 4rem;
    padding: 3rem 0 4rem;
  }
  .hero-image {
    flex-shrink: 0;
    width: 15rem;
    height: 15rem;
    padding: 3rem;
    object-fit: contain;
    background: radial-gradient(closest-side, rgb(from ${theme.primaryColor} r g b / 0.3), transparent);
  }
  .hero-title {
    width: fit-content;
    margin: 0;
    font-size: 4rem;
    font-weight: 700;
    line-height: 1.2;
    letter-spacing: -0.03em;
    color: transparent;
    background: linear-gradient(120deg, ${primaryTextColor} 30%, ${theme.primaryColor}) text;
  }
  .hero-desc {
    max-width: 36rem;
    margin: 1rem 0 0;
    font-size: 1.5rem;
    line-height: 1.5;
    text-wrap: balance;
    color: rgb(from ${theme.textColor} r g b / 0.7);
  }
  .hero-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1rem;
    margin-top: 2rem;
  }
  @media (width < 54rem) {
    .hero {
      flex-direction: column-reverse;
      gap: 1rem;
      padding-top: 1rem;
      text-align: center;
    }
    .hero-image {
      width: 7rem;
      height: 7rem;
      padding: 2rem;
    }
    .hero-title,
    .hero-desc {
      margin-inline: auto;
    }
    .hero-actions {
      justify-content: center;
    }
  }
  .action {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.6rem 1.75rem;
    font-weight: 500;
    border: 1px solid ${theme.borderColor};
    border-radius: 10em;
    &:hover {
      border-color: ${primaryTextColor};
    }
  }
  .primary {
    border-color: transparent;
    color: ${theme.backgroundColor};
    background: ${primaryTextColor};
    &:hover {
      border-color: transparent;
      filter: brightness(1.1);
    }
  }
  .features {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 1rem;
    margin: 0 0 4rem;
    &[data-columns='4'] {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
  }
  @media (width < 54rem) {
    .features,
    .features[data-columns='4'] {
      grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
    }
  }
  .feature {
    position: relative;
    padding: 1.75rem;
    border: 1px solid ${theme.borderColor};
    border-radius: ${theme.normalRound};
    background: rgb(from ${theme.textColor} r g b / 0.02);
    transition: border-color 0.2s;
    &:has(.feature-link):is(:hover, :focus-within) {
      border-color: rgb(from ${theme.primaryColor} r g b / 0.6);
    }
    dt {
      font-size: 1.1rem;
      font-weight: 600;
    }
    dt:has(.feature-link) {
      padding-inline-end: 1.5rem;
    }
    dd {
      margin: 0.75rem 0 0;
      color: rgb(from ${theme.textColor} r g b / 0.6);
    }
    /* Keep inline Markdown links above the card link. */
    dd a {
      position: relative;
    }
  }
  .feature-link::part(link)::after {
    content: '→' / '';
    position: absolute;
    inset: 0;
    padding: 1.5rem;
    text-align: end;
    font-size: 1.25rem;
    opacity: 0.4;
  }
  .feature-icon {
    display: grid;
    place-items: center;
    width: 3rem;
    height: 3rem;
    margin-bottom: 1.25rem;
    font-size: 2rem;
    object-fit: contain;
    border-radius: ${theme.normalRound};
    background: rgb(from ${theme.primaryColor} r g b / 0.1);
  }
  @media not ${`(${mediaQuery.DESKTOP})`} {
    :scope {
      display: block;
    }
    .toc {
      display: none;
    }
  }
  @media ${mediaQuery.PHONE} {
    .pager {
      grid-template-columns: 1fr;
    }
    .next {
      grid-column: auto;
    }
    .hero-title {
      font-size: 2.5rem;
    }
    .hero-desc {
      font-size: 1.2rem;
    }
  }
  @media print {
    .toc,
    .meta,
    .pager {
      display: none;
    }
  }
`;

/** Internal links use `path` and can include a language prefix. */
const renderLink = (cls: string, link: string, content: unknown) => {
  if (!link.startsWith('/')) return html`<gem-link class=${cls} href=${link}>${content}</gem-link>`;
  const { pathname, search, hash } = new URL(link, 'gbp:/');
  return html`<gem-link class=${cls} path=${pathname} query=${search} hash=${hash}>${content}</gem-link>`;
};

const formatDate = (date: string) =>
  new Intl.DateTimeFormat(i18n.currentLanguage, { dateStyle: 'medium' }).format(new Date(date));

@page({
  title: ({ data }) => data.title,
  meta: ({ data }) => ({ description: data.description || undefined }),
})
@adoptedStyle(markdownStyle)
@adoptedStyle(style)
export default class DocPage extends GemElement {
  @property data?: Doc;

  // Update before rendering document plugins. Plugins use paths consistent with the document.
  @memo((i) => [i.data])
  #updateBookStore = () => bookStore({ ...getPathState(history.getParams().path), doc: this.data });

  // When the client navigates to an address with a hash, scroll to the corresponding heading, for example, in search results.
  @effect((i) => [i.data])
  #scrollToHash = () => {
    if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  };

  // Title has been updated after page data loading.
  @effect((i) => [i.data])
  #trackPageView = () => {
    if (__GEM_BOOK_CONFIG__.ga) trackPageView(__GEM_BOOK_CONFIG__.ga);
  };

  #renderHome = ({ hero, features = [] }: Home) => html`
    <section v-if=${!!hero} class="hero">
      <div>
        <h1 class="hero-title">${hero?.title}</h1>
        <p v-if=${!!hero?.desc} class="hero-desc">${htmlTemplate(hero?.desc || '')}</p>
        <div class="hero-actions">
          ${hero?.actions?.map(({ title, link }, index) =>
            renderLink(index ? 'action' : 'action primary', link, html`${title}${index ? icons.forward : ''}`),
          )}
        </div>
      </div>
      ${__GEM_BOOK_CONFIG__.icon ? html`<img class="hero-image" src=${__GEM_BOOK_CONFIG__.icon} alt="" />` : ''}
    </section>
    <dl v-if=${!!features.length} class="features" data-columns=${features.length % 4 === 0 ? '4' : '3'}>
      ${features.map(
        ({ icon, title, desc, link }) => html`
          <div class="feature">
            ${
              // SSR includes hidden v-if branches, so browsers would still fetch images inside them.
              !icon
                ? ''
                : [...icon].length <= 3
                  ? html`<span class="feature-icon">${icon}</span>`
                  : html`<img class="feature-icon" src=${icon} alt="" />`
            }
            <dt>${link ? renderLink('feature-link', link, title) : title}</dt>
            <dd>${htmlTemplate(desc)}</dd>
          </div>
        `,
      )}
    </dl>
  `;

  #renderMeta = ({ editUrl, lastUpdated }: Doc) => html`
    <div v-if=${!!editUrl} class="meta">
      <a class="edit" href=${editUrl} target="_blank">
        ${icons.compose} ${i18n.get('editLink', isGitLab() ? 'GitLab' : 'GitHub')}
      </a>
      <span v-if=${!!lastUpdated} class="updated">
        ${i18n.get('lastUpdated')}:
        <a href=${lastUpdated?.url} title=${lastUpdated?.message} target="_blank">
          <time datetime=${lastUpdated?.date}>${lastUpdated && formatDate(lastUpdated.date)}</time>
        </a>
      </span>
    </div>
  `;

  #renderPager = ({ prev, next }: Doc) => html`
    <nav v-if=${!!(prev || next)} class="pager">
      <gem-link v-if=${!!prev} class="pager-link prev" path=${prev?.link} title=${i18n.get('prev')}>
        <span class="arrow">←</span>
        <span class="title">${prev?.title}</span>
      </gem-link>
      <gem-link v-if=${!!next} class="pager-link next" path=${next?.link} title=${i18n.get('next')}>
        <span class="arrow">→</span>
        <span class="title">${next?.title}</span>
      </gem-link>
    </nav>
  `;

  #renderOldVersion = ({ oldVersion }: Doc) => html`
    <div v-if=${!!oldVersion} class="old-version">
      ${i18n.get('oldVersion', oldVersion?.name || '')}
      <gem-link path=${oldVersion?.latest}>${i18n.get('viewLatest')}</gem-link>
    </div>
  `;

  @template()
  #content = () => {
    const doc = this.data!;
    if (doc.home) {
      return html`${this.#renderHome(doc.home)}<article class="markdown">${htmlTemplate(doc.html)}</article>`;
    }
    const headings = doc.headings.filter(({ level }) => level === 2 || level === 3);
    return html`
      <div>
        ${this.#renderOldVersion(doc)}
        <article class="markdown">${htmlTemplate(doc.html)}</article>
        ${this.#renderMeta(doc)} ${this.#renderPager(doc)}
      </div>
      <!-- Reserve space even without a table of contents to keep content width consistent. -->
      <aside class="toc"><gem-book-toc v-if=${!!headings.length} .headings=${headings}></gem-book-toc></aside>
    `;
  };
}
