import { expect } from '@mantou/gem/test/utils';

import { TapDialogElement } from './dialog';

it('handles Escape inside a dialog before application shortcuts', async () => {
  const parent = document.createElement('div');
  const dialog = new TapDialogElement({ open: true });
  const input = document.createElement('input');
  const keys: string[] = [];
  let closes = 0;
  parent.addEventListener('keydown', (evt) => keys.push(evt.code));
  dialog.addEventListener('close', () => closes++);
  input.addEventListener('keydown', (evt) => evt.preventDefault());
  dialog.append(input);
  parent.append(dialog);
  document.body.append(parent);
  try {
    await Promise.resolve();
    for (const code of ['Escape', 'KeyA']) {
      input.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, composed: true, cancelable: true }));
    }
    await Promise.resolve();
    expect(closes).to.equal(1);
    expect(keys).to.eql(['KeyA']);
  } finally {
    parent.remove();
  }
});
