// @ts-nocheck
import { state, GemElement } from "@mantou/gem";
export class Stage extends GemElement {
    @state
    playing: boolean;
    getState() {
        const state = 1;
        return state;
    }
    render(html: string) {
        const { css } = this;
        return html + css;
    }
}
