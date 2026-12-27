// Since only the function body is copied, external variables cannot be referenced.
/**
 * Install when DevTools is opened: in the Performance panel, add a Gem profile to record the time taken to render each element template.
 * Do not record when extensions are not installed or DevTools are not opened.
 */
export const installPerformanceTrack = () => {
  const install = () => {
    const { __GEM_DEVTOOLS__HOOK__: hook, __GEM_DEVTOOLS__STORE__: store } = window;
    if (!hook?.setEngine || !store) return false;
    if (store.performanceTrack) return true;
    const { setEngine, html, render } = hook;
    const measuredRender: typeof render = (value, container, options) => {
      const start = performance.now();
      const result = render(value, container, options);
      const host = container instanceof ShadowRoot ? container.host : container;
      performance.measure((host as Element).localName || '#fragment', {
        start,
        detail: { devtools: { dataType: 'track-entry', track: 'Gem', color: 'primary' } },
      });
      return result;
    };
    setEngine(html, measuredRender);
    // Scan `render` from `hook` to wrap and restore, preserving records.
    hook.render = measuredRender;
    store.performanceTrack = true;
    return true;
  };
  // Gem might not have loaded yet when the page is initially navigated.
  if (!install()) window.addEventListener('load', install, { once: true });
};
