import { i18n } from '$gemkit/i18n';
import { getSite } from '../lib/content.server';

// Language is determined by the request path. Each request is independent.
export const load = () => getSite(i18n.currentLanguage);
