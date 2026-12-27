import type { GemRouteElement } from '../../elements/route';
import { html } from '../../lib/element';
import { history } from '../../lib/history';
import { expect, fixture, nextFrame, waitForPopState } from '../utils';

import '../../elements/route';

const routes = [{ pattern: '*', content: html`<div style="height: 1000px"></div>` }];

// Scroll position is updated after route rendering. Restoration might be delayed by a microtask and is guaranteed to be updated after `routechange`.
const rendered = (route: GemRouteElement) =>
  new Promise((resolve) => route.addEventListener('routechange', resolve, { once: true }));

let container: HTMLElement;

async function createRoute() {
  container = await fixture(
    html`<div style="height: 100px; overflow: auto"><gem-route .routes=${routes}></gem-route></div>`,
  );
  return container.querySelector<GemRouteElement>('gem-route')!;
}

async function navigate(route: GemRouteElement, action: () => void) {
  const promise = rendered(route);
  action();
  await promise;
}

describe('<gem-route> scrollContainer', () => {
  // All routes share scroll position to avoid preserving previous route's scroll location.
  afterEach(() => container.remove());

  it('scrolls to the top on navigation, restores on back, and preserves position on rerender', async () => {
    const route = await createRoute();
    route.scrollContainer = container;
    await nextFrame();
    await navigate(route, () => history.push({ path: '/scroll-a' }));
    container.scrollTop = 300;
    await navigate(route, () => history.push({ path: '/scroll-b' }));
    expect(container.scrollTop).to.equal(0);
    container.scrollTop = 100;
    await navigate(route, () => (route.key = 1));
    expect(container.scrollTop).to.equal(100);
    await navigate(route, () => waitForPopState(() => history.back()));
    expect(container.scrollTop).to.equal(300);
  });

  it('scrolls to the top when a history entry has no saved position', async () => {
    const route = await createRoute();
    await navigate(route, () => history.push({ path: '/scroll-c' }));
    await navigate(route, () => history.push({ path: '/scroll-d' }));
    route.scrollContainer = container;
    await nextFrame();
    container.scrollTop = 50;
    await navigate(route, () => waitForPopState(() => history.back()));
    expect(container.scrollTop).to.equal(0);
  });

  it('preserves document scroll position when a history entry has no saved position', async () => {
    // Avoid browser restoring scroll position
    window.history.scrollRestoration = 'manual';
    document.body.style.minHeight = '3000px';
    const route = await createRoute();
    await navigate(route, () => history.push({ path: '/scroll-f' }));
    await navigate(route, () => history.push({ path: '/scroll-g' }));
    route.scrollContainer = document.scrollingElement!;
    await nextFrame();
    scrollTo(0, 50);
    await navigate(route, () => waitForPopState(() => history.back()));
    expect(scrollY).to.equal(50);
    scrollTo(0, 0);
    document.body.style.minHeight = '';
    window.history.scrollRestoration = 'auto';
  });

  it('waits for scrollWait before restoring the scroll position', async () => {
    const route = await createRoute();
    route.scrollContainer = container;
    let resolve = () => {};
    const ready = new Promise<void>((r) => (resolve = r));
    route.scrollWait = () => ready;
    await nextFrame();
    await navigate(route, () => history.push({ path: '/scroll-h' }));
    container.scrollTop = 300;
    await navigate(route, () => history.push({ path: '/scroll-i' }));
    expect(container.scrollTop).to.equal(0);
    await navigate(route, () => waitForPopState(() => history.back()));
    expect(container.scrollTop).to.equal(0);
    resolve();
    await ready;
    expect(container.scrollTop).to.equal(300);
  });

  it('skips scrolling when the container is empty', async () => {
    const route = await createRoute();
    route.scrollContainer = () => null;
    await nextFrame();
    container.scrollTop = 80;
    await navigate(route, () => history.push({ path: '/scroll-e' }));
    expect(container.scrollTop).to.equal(80);
  });
});
