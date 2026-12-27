import { adoptedStyle, css, GemElement, history, html, memo, property, template } from '@mantou/gem';
import { type ErrorData, type Params, page } from '@mantou/gemkit';

import { i18n } from '$gemkit/i18n';
import { getPathState } from '../lib/site';
import { primaryTextColor, theme } from '../lib/theme';
import { bookStore } from '../plugin';

import '@mantou/gem/elements/link';

const style = css`
  :scope {
    display: block;
    padding-block: 4rem;
    text-align: center;
  }
  h1 {
    margin: 0;
    font-size: 4rem;
  }
  p {
    color: rgb(from ${theme.textColor} r g b / 0.6);
  }
  gem-link {
    color: ${primaryTextColor};
    text-decoration: none;
  }
`;

/** Show localized message for 404, otherwise display error message. */
const getMessage = ({ status, message }: ErrorData) => (status === 404 ? i18n.get('notFound') : message);

/** Error page, mismatched path, and the `notFound()` in `load` also uses this page */
@page<Params, ErrorData>({ title: ({ data }) => getMessage(data) })
@adoptedStyle(style)
export default class ErrorPage extends GemElement {
  @property data?: ErrorData;

  @memo((i) => [i.data])
  #updateBookStore = () => bookStore({ ...getPathState(history.getParams().path), doc: undefined });

  @template()
  #content = () => {
    const error = this.data || { status: 404, message: '' };
    return html`
      <h1>${error.status}</h1>
      <p>${getMessage(error)}</p>
      <gem-link path="/">${i18n.get('backHome')}</gem-link>
    `;
  };
}
