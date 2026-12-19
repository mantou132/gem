// @ts-nocheck
import { customElement, GemElement } from '@mantou/gem';
import { server } from '@mantou/gemkit';

export const shared = 1;

@customElement('app-markdown')
@server()
export class AppMarkdownElement extends GemElement {}
