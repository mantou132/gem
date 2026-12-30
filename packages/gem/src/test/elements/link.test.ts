import type { GemActiveLinkElement, GemLinkElement } from '../../elements/link';
import { html } from '../../lib/element';
import { history } from '../../lib/history';
import { expect, fixture, nextFrame } from '../utils';

import '../../elements/link';

describe('GemLinkElement', () => {
  it('marks a matching pattern as the current page', async () => {
    const ele: GemActiveLinkElement = await fixture(
      html`<gem-active-link pattern="/*" href="/#测试">active-link</gem-active-link>`,
    );
    expect(ele.active).to.equal(true);
    expect(ele.internals.ariaCurrent).to.equal('page');
  });
  it('updates the current page when the route changes', async () => {
    const previous = history.getParams();
    const ele: GemActiveLinkElement = await fixture(html`<gem-active-link path="/docs">Docs</gem-active-link>`);
    expect(ele.internals.ariaCurrent).to.equal(null);
    history.replace({ path: '/docs' });
    await nextFrame();
    expect(ele.active).to.equal(true);
    expect(ele.internals.ariaCurrent).to.equal('page');
    history.replace(previous);
    await nextFrame();
    expect(ele.active).to.equal(false);
    expect(ele.internals.ariaCurrent).to.equal(null);
  });
  it('preserves an explicit aria-current value', async () => {
    const ele: GemActiveLinkElement = await fixture(
      html`<gem-active-link pattern="/*" href="/docs" aria-current="location">Docs</gem-active-link>`,
    );
    expect(ele.active).to.equal(true);
    expect(ele.ariaCurrent).to.equal('location');
  });
  it('basePath', async () => {
    const ele: GemLinkElement = await fixture(html`<gem-link href="/a">a</gem-link>`);
    const getHref = () => new URL(ele.shadowRoot!.querySelector('a')!.href).pathname;
    expect(getHref()).to.equal('/a');
    history.basePath = '/base';
    await nextFrame();
    expect(getHref()).to.equal('/base/a');
    history.basePath = '';
  });
});
