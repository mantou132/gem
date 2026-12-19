import { expect } from '@mantou/gem/test/utils';

import { setBodyInert } from './element';

it('`setBodyInert` restores inert cleanly across stacked and out-of-order closes', () => {
  const app = document.createElement('div');
  const preInert = document.createElement('div');
  preInert.inert = true;
  document.body.append(app, preInert);

  const m1 = document.createElement('div');
  const restore1 = setBodyInert(m1);
  document.body.append(m1);
  expect(app.inert).to.equal(true);
  expect(m1.inert).to.equal(false);

  const m2 = document.createElement('div');
  const restore2 = setBodyInert(m2);
  document.body.append(m2);
  expect(app.inert).to.equal(true);
  expect(m1.inert).to.equal(true);
  expect(m2.inert).to.equal(false);

  // Out-of-order close: closing m1 first keeps m2 active and app inert.
  restore1();
  restore1(); // idempotent
  expect(m1.inert).to.equal(true);
  expect(m2.inert).to.equal(false);
  expect(app.inert).to.equal(true);

  // Closing the last modal restores original inert state.
  restore2();
  expect(m2.inert).to.equal(true);
  expect(app.inert).to.equal(false);
  expect(preInert.inert).to.equal(true);

  app.remove();
  preInert.remove();
  m1.remove();
  m2.remove();
});
