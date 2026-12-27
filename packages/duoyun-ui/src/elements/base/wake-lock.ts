/** The screen will not automatically turn off as long as any element is visible on the screen. */

import { logger } from '@mantou/gem/helper/logger';
import { mounted } from '@mantou/gem/lib/decorators';
import { addListener } from '@mantou/gem/lib/utils';

import { DuoyunVisibleBaseElement } from './visible';

export function wakeLock(ele: DuoyunWakeLockBaseElement) {
  let wakeLockPromise: Promise<WakeLockSentinel> | null = null;

  const listener = async () => {
    if (document.visibilityState === 'visible' && ele.visible) {
      wakeLockPromise = navigator.wakeLock?.request('screen');

      // log
      wakeLockPromise?.then((lock) => {
        logger.info('wake lock created!');
        lock.addEventListener('release', () => {
          logger.info('wake lock released!');
        });
      });
    } else {
      (await wakeLockPromise)?.release();
    }
  };

  // The lock automatically expires when the page is not active.
  const removeListener = addListener(document, 'visibilitychange', listener);
  const removeShowListener = addListener(ele, 'show', listener);
  const removeHideListener = addListener(ele, 'hide', listener);
  return async () => {
    removeListener();
    removeShowListener();
    removeHideListener();

    (await wakeLockPromise)?.release();
  };
}

export class DuoyunWakeLockBaseElement extends DuoyunVisibleBaseElement {
  @mounted()
  #init = () => wakeLock(this);
}
