import { expect } from '@mantou/gem/test/utils';

import { Dialog } from './dialog';
import { PhotoBrowser } from './photo-browser';
import { Sheet } from './sheet';

describe('modal inert', () => {
  it('locks body inert by default and restores it on close', async () => {
    const app = document.createElement('div');
    document.body.append(app);
    try {
      const result = Sheet.open({ body: 'sheet' });
      expect(app.inert).to.equal(true);
      result.sheet.close(null);
      await result;
      expect(app.inert).to.equal(false);
    } finally {
      app.remove();
    }
  });

  it('keeps body interactive when disableInert is set', async () => {
    const app = document.createElement('div');
    document.body.append(app);
    try {
      const sheetResult = Sheet.open({ body: 'sheet', disableInert: true });
      expect(app.inert).to.equal(false);
      sheetResult.sheet.close(null);
      await sheetResult;
      expect(app.inert).to.equal(false);

      const dialogResult = Dialog.open({ body: 'dialog', disableInert: true });
      dialogResult.catch(() => {});
      expect(app.inert).to.equal(false);
      dialogResult.modal.close(null);
      await dialogResult.catch(() => {});

      const browserResult = PhotoBrowser.open({ items: [{ src: '' }], disableInert: true });
      expect(app.inert).to.equal(false);
      browserResult.browser.close(null);
      await browserResult;
    } finally {
      app.remove();
    }
  });
});
