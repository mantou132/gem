import './dom';

import test from 'node:test';

import { render as litRender } from '@mantou/gem/lib/lit-html';

import '../client';

import { hydrateContainer } from '../client/hydration';
import * as fx from './fixtures/templates';
import { ssr } from './ssr';

const T = 'templates.ts';

async function mkContainer(name: keyof typeof fx, ...args: unknown[]) {
  const div = document.createElement('div');
  div.innerHTML = await ssr(T, name, ...args);
  return div;
}

test('hydrateContainer: sets container._$litPart$', async ({ assert }) => {
  const container = await mkContainer('span', 'hello');
  assert.equal((container as any)._$litPart$, undefined);
  hydrateContainer(fx.span('hello'), container);
  assert.notEqual((container as any)._$litPart$, undefined);
});

test('hydrateContainer: points startNode at the existing root marker with the template digest', async ({ assert }) => {
  const container = await mkContainer('span', 'hello');
  hydrateContainer(fx.span('hello'), container);
  const part = (container as any)._$litPart$;
  assert.equal(part._$startNode.nodeType, Node.COMMENT_NODE);
  assert.match(part._$startNode.data, /^#\w+$/);
  assert.equal(part._$startNode.parentNode, container);
});

test('hydrateContainer: stores a TemplateInstance in _$committedValue', async ({ assert }) => {
  const container = await mkContainer('span', 'hello');
  hydrateContainer(fx.span('hello'), container);
  const instance = (container as any)._$litPart$._$committedValue;
  assert.notEqual(instance._$template, undefined);
  assert.equal(Array.isArray(instance._$parts), true);
});

test('hydrateContainer: matches _$committedValue._$template to the render result', async ({ assert }) => {
  const result = fx.span('hello');
  const container = await mkContainer('span', 'hello');
  hydrateContainer(result, container);
  const part = (container as any)._$litPart$;
  assert.equal(part._$committedValue._$template, part._$getTemplate(result));
});

test('litRender: reuses static DOM nodes after hydration', async ({ assert }) => {
  const container = await mkContainer('spanTarget', 'hello');
  const spanBefore = container.querySelector('span.target');
  assert.notEqual(spanBefore, null);
  hydrateContainer(fx.spanTarget('hello'), container);
  litRender(fx.spanTarget('hello'), container);
  assert.equal(container.querySelector('span.target'), spanBefore);
});

test('litRender: reuses nested static nodes after hydration', async ({ assert }) => {
  const container = await mkContainer('nestedStatic', 'text');
  const divBefore = container.querySelector('div');
  const pBefore = container.querySelector('p.p');
  hydrateContainer(fx.nestedStatic('text'), container);
  litRender(fx.nestedStatic('text'), container);
  assert.equal(container.querySelector('div'), divBefore);
  assert.equal(container.querySelector('p.p'), pBefore);
});

test('litRender: updates dynamic text after hydration', async ({ assert }) => {
  const container = await mkContainer('span', 'before');
  hydrateContainer(fx.span('before'), container);
  litRender(fx.span('after'), container);
  assert.equal(container.querySelector('span')?.textContent, 'after');
});

test('litRender: updates adjacent ChildPart instances after hydration', async ({ assert }) => {
  const container = await mkContainer('twoParts', 'A', 'B');
  const divBefore = container.querySelector('div');
  const hrBefore = container.querySelector('hr');
  const textBefore = divBefore?.childNodes[1];
  hydrateContainer(fx.twoParts('X', 'Y'), container);
  const expected = /^<!--\?lit\$\d+\$-->X<!--\/lit--><hr><!--\?lit\$\d+\$-->Y$/;
  assert.match(
    container.querySelector('div')!.innerHTML,
    expected,
    'Hydration means initial rendering; inconsistent values will be corrected',
  );
  assert.equal(container.querySelector('div')?.childNodes[1], textBefore);
  litRender(fx.twoParts('X', 'Y'), container);
  assert.match(container.querySelector('div')!.innerHTML, expected, 'Update rendering, without altering structure');
  assert.equal(container.querySelector('div'), divBefore);
  assert.equal(container.querySelector('hr'), hrBefore);
});

test('hydrates nested TemplateResult instances', async ({ assert }) => {
  const container = await mkContainer('nested', 'hello');
  const divBefore = container.querySelector('div');
  const emBefore = container.querySelector('em');
  hydrateContainer(fx.nested('world'), container);
  litRender(fx.nested('world'), container);
  assert.equal(container.querySelector('div'), divBefore);
  assert.equal(container.querySelector('em'), emBefore);
  assert.equal(emBefore?.textContent, 'world');
});

test('hydrates the render container of a light DOM custom element', async ({ assert }) => {
  const container = await mkContainer('lightElement');
  const el = container.querySelector('hydration-light')!;
  const spanBefore = el.querySelector('span.label');
  assert.notEqual(spanBefore, null);
  document.body.append(container);
  assert.equal(el.querySelector('span.label'), spanBefore, 'Reuse node after mounting');
  container.remove();
});

test('hydrateContainer: tolerates repeated calls', async ({ assert }) => {
  const container = await mkContainer('span', 'hello');
  hydrateContainer(fx.span('hello'), container);
  assert.doesNotThrow(() => hydrateContainer(fx.span('hello'), container));
});

test('hydrates the active v-if branch and allows switching branches', async ({ assert }) => {
  const container = await mkContainer('condition', false);
  const [a, b] = container.querySelectorAll('p');
  hydrateContainer(fx.condition(false), container);
  assert.equal(container.querySelector('div')?.textContent, 'B', 'The hidden branch has been removed');
  assert.equal(container.querySelector('p'), b, 'The displayed branch is being reused');
  assert.equal(b.hasAttribute('v-else'), false);
  litRender(fx.condition(true), container);
  assert.equal(container.querySelector('p'), a, 'Switch to the SSR branch');
  assert.equal(a.getAttribute('style'), 'color: red;', 'Restore the original styles');
  assert.equal(a.hasAttribute('ssr-hidden'), false);
});

test('reuses hydrated list items across insertions and removals', async ({ assert }) => {
  const container = await mkContainer('list', ['a', 'b']);
  const [a, b] = container.querySelectorAll('li');
  hydrateContainer(fx.list(['a', 'b']), container);
  litRender(fx.list(['a', 'x', 'c']), container);
  const lis = container.querySelectorAll('li');
  assert.equal(lis[0], a);
  assert.equal(lis[1], b);
  assert.deepEqual(
    [...lis].map((e) => e.textContent),
    ['a', 'x', 'c'],
  );
  litRender(fx.list(['y']), container);
  assert.deepEqual(
    [...container.querySelectorAll('li')].map((e) => e.textContent),
    ['y'],
  );
});

test('preserves static text after a nested template during hydration', async ({ assert }) => {
  const container = await mkContainer('nestedTail', 'x');
  hydrateContainer(fx.nestedTail('x'), container);
  litRender(fx.nestedTail('y'), container);
  assert.equal(container.querySelector('b')?.textContent, 'y tail');
});

test('hydrates event bindings', async ({ assert }) => {
  let count = 0;
  const container = await mkContainer('button');
  hydrateContainer(
    fx.button(() => count++),
    container,
  );
  container.querySelector('button')!.click();
  assert.equal(count, 1);
});

test('skips light DOM styles during hydration', async ({ assert }) => {
  const container = await mkContainer('styledChild', 'a', 'b');
  assert.notEqual(container.querySelector('hydration-styled > style'), null);
  const [i, b] = [container.querySelector('i'), container.querySelector('b')];
  hydrateContainer(fx.styledChild('a', 'b'), container);
  litRender(fx.styledChild('x', 'y'), container);
  assert.equal(container.querySelector('i'), i);
  assert.equal(container.querySelector('b'), b);
  assert.deepEqual([i?.textContent, b?.textContent], ['x', 'y']);
});

test('hydrates raw content when the template returns undefined', async ({ assert }) => {
  const container = await mkContainer('htmlContent', 'a');
  const [raw, p] = [container.querySelector('b'), container.querySelector('p')];
  assert.equal(raw?.textContent, 'raw');
  hydrateContainer(fx.htmlContent('a'), container);
  litRender(fx.htmlContent('b'), container);
  assert.equal(container.querySelector('p'), p);
  assert.equal(p?.textContent, 'b');
  assert.equal(container.querySelector('b'), raw, 'Retain original content during hydration');
});

test('renders bindings in raw text elements on the client', async ({ assert, mock }) => {
  const warn = mock.method(console, 'warn', () => {});
  const container = await mkContainer('rawText', 'red', 'white', 'a');
  assert.equal(container.querySelector('style')?.textContent, 'p{color:red;background:white}');
  hydrateContainer(fx.rawText('red', 'white', 'a'), container);
  litRender(fx.rawText('blue', 'black', 'b'), container);
  assert.equal(container.querySelector('style')?.textContent, 'p{color:blue;background:black}');
  assert.equal(container.querySelector('p')?.textContent, 'b');
  assert.equal(warn.mock.callCount(), 1);
});

test('hydrates elements whose templates return null', async ({ assert }) => {
  const container = await mkContainer('nullTemplate', 'a');
  const p = container.querySelector('p');
  document.body.append(container);
  hydrateContainer(fx.nullTemplate('a'), container);
  litRender(fx.nullTemplate('b'), container);
  assert.equal(container.querySelector('p'), p);
  assert.equal(p?.textContent, 'b');
  container.remove();
});

test('stops at the container boundary when hydrating the last light DOM child', async ({ assert }) => {
  const container = await mkContainer('lightLast', 'a', 'b');
  const span = container.querySelector('span.label');
  document.body.append(container);
  assert.equal(container.querySelector('span.label'), span, 'Reuse nodes when element is hydrated');
  hydrateContainer(fx.lightLast('a', 'b'), container);
  litRender(fx.lightLast('x', 'y'), container);
  assert.equal(container.querySelector('footer')?.textContent, 'xy');
  container.remove();
});
