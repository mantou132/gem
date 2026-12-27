/** Google Analytics: manually send page views on client navigation */
let gtag: ((...args: unknown[]) => void) | undefined;

export function trackPageView(id: string) {
  if (!gtag) {
    const dataLayer: unknown[] = ((window as any).dataLayer ||= []);
    // gtag requires an `arguments` object
    gtag = function () {
      // biome-ignore lint/complexity/noArguments: Conventions of gtag.js
      dataLayer.push(arguments);
    };
    gtag('js', new Date());
    gtag('config', id, { send_page_view: false });
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${id}`;
    document.head.append(script);
  }
  gtag('event', 'page_view', {
    page_location: location.href,
    page_path: location.pathname,
    page_title: document.title,
  });
}
