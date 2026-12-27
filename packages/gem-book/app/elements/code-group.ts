import {
  adoptedStyle,
  attribute,
  classMap,
  createState,
  css,
  customElement,
  GemElement,
  html,
  shadow,
  template,
} from '@mantou/gem';

import { primaryTextColor, theme } from '../lib/theme';
import type { CodeFile } from '../lib/types';

const style = css`
  :host {
    display: block;
    margin: 2rem 0;
    border-radius: ${theme.normalRound};
    overflow: hidden;
    background: rgb(from ${theme.textColor} r g b / 0.05);
  }
  .tabs {
    display: flex;
    padding-inline: 0.5em;
    font-size: 0.875em;
    border-bottom: 1px solid ${theme.borderColor};
  }
  .tab {
    all: unset;
    padding: 0.6em 0.75em;
    cursor: pointer;
    color: rgb(from ${theme.textColor} r g b / 0.6);
  }
  .tab:hover,
  .current {
    color: ${primaryTextColor};
  }
  .current {
    box-shadow: inset 0 -2px currentColor;
  }
  ::slotted(*) {
    margin: 0 !important;
    border-radius: 0 !important;
    background: none !important;
  }
`;

/** Default files shown: the files of `active`, otherwise the first non-hidden file. */
export function getDefaultFile(files: CodeFile[]) {
  const active = files.findIndex(({ status }) => status === 'active');
  return active >= 0
    ? active
    : Math.max(
        files.findIndex(({ status }) => status !== 'hidden'),
        0,
      );
}

/** Child slots and `files` are generated when the server renders Markdown. */
@customElement('gbp-code-group')
@adoptedStyle(style)
@shadow()
export class GbpCodeGroupElement extends GemElement {
  /** File name and status of the code block, JSON */
  @attribute files: string;

  #state = createState({ current: -1 });

  @template()
  #content = () => {
    const files: CodeFile[] = JSON.parse(this.files || '[]');
    const current = this.#state.current < 0 ? getDefaultFile(files) : this.#state.current;
    return html`
      <div class="tabs">
        ${files.map(
          ({ filename, status }, index) => html`
            <button
              v-if=${status !== 'hidden'}
              class=${classMap({ tab: true, current: index === current })}
              @click=${() => this.#state({ current: index })}
            >
              ${filename}
            </button>
          `,
        )}
      </div>
      <slot name=${current}></slot>
    `;
  };
}
