import {
  adoptedStyle,
  attribute,
  boolattribute,
  connectStore,
  customElement,
  fallback,
  numattribute,
  property,
  shadow,
} from '../../lib/decorators';
import { createState, css, GemElement, html } from '../../lib/element';
import { createStore } from '../../lib/store';
import { expect, fixture, nextFrame } from '../utils';

const store = createStore({
  a: 1,
});

const styles = css`
  :host {
    background: rgb(255, 0, 0);
  }
`;

@connectStore(store)
@adoptedStyle(styles)
@customElement('gem-demo')
@shadow()
class GemDemo extends GemElement {
  @attribute longAttr: string;
  @attribute attr: string;
  @boolattribute disabled: boolean;
  @numattribute count: number;
  @property prop = { value: '' };

  #state = createState({ value: '' });

  renderCount = 0;

  render() {
    if (this.attr === 'error') throw new Error();
    const { attr, disabled, count, prop } = this;
    const { value } = this.#state;
    this.renderCount++;
    return html`attr: ${attr}, disabled: ${disabled}, count: ${count}, prop: ${prop.value}, state: ${value}`;
  }

  @fallback()
  #error = () => html`Error`;
}

describe('Gem element basics', () => {
  it('upgrades elements defined after creation', async () => {
    const el: DeferGemElement = await fixture(html`
      <defer-gem-demo attr="attr" .prop=${{ value: 'prop' }}></defer-gem-demo>
    `);
    expect(el.prop.value).to.equal('prop');
    @customElement('defer-gem-demo')
    class DeferGemElement extends GemElement {
      @attribute attr: string;
      @property prop: { value: string };
    }
    await nextFrame();
    expect(el.prop.value).to.equal('prop');
    expect(el.attr).to.equal('attr');
  });
  it('shares styles through adoptedStyleSheets', async () => {
    const el = await fixture(html`<gem-demo attr="attr" .prop=${{ value: 'prop' }}></gem-demo>`);
    expect(window.getComputedStyle(el).backgroundColor).to.equal('rgb(255, 0, 0)');
  });
  it('renders a Gem element', async () => {
    const el: GemDemo = await fixture(html`<gem-demo attr="attr" .prop=${{ value: 'prop' }}></gem-demo>`);
    expect(el.shadowRoot?.textContent).to.equal('attr: attr, disabled: false, count: 0, prop: prop, state: ');
    await Promise.resolve();
    expect(el.renderCount).to.equal(1);
    el.update();
    await Promise.resolve();
    expect(el.renderCount).to.equal(2);
    const errEl: GemDemo = await fixture(html`<gem-demo attr="error"></gem-demo>`);
    expect(errEl.shadowRoot?.textContent).to.equal('Error');
  });
  it('reads attributes', async () => {
    const el: GemDemo = await fixture(html`
      <gem-demo attr="attr" ?disabled=${true} count=${1} long-attr="hi"></gem-demo>
    `);
    expect(el.attr).to.equal('attr');
    expect(el.longAttr).to.equal('hi');
    expect(el.disabled).to.equal(true);
    expect(el.count).to.equal(1);
  });

  it('updates attributes', async () => {
    const el: GemDemo = await fixture(html`<gem-demo attr="attr"></gem-demo>`);
    expect(el.renderCount).to.equal(1);
    el.attr = 'rrr';
    el.attr = 'value';
    el.disabled = true;
    el.count = 2;
    await Promise.resolve();
    // No update triggered for identical values
    el.attr = 'value';
    el.disabled = true;
    el.count = 2;
    await Promise.resolve();
    expect(el.renderCount).to.equal(2);
    expect(el.attr).to.equal('value');
    expect(el.disabled).to.equal(true);
    expect(el.count).to.equal(2);
    expect(el.shadowRoot?.textContent).to.equal('attr: value, disabled: true, count: 2, prop: , state: ');
    // @ts-expect-error
    el.attr = null;
    await Promise.resolve();
    expect(el.hasAttribute('attr')).to.equal(false);
  });

  it('observes changes from setAttribute, removeAttribute, and toggleAttribute', async () => {
    const el: GemDemo = await fixture(html`<gem-demo></gem-demo>`);
    el.setAttribute('attr', 'a');
    el.toggleAttribute('disabled');
    expect(el.attr).to.equal('a');
    expect(el.disabled).to.equal(true);
    el.removeAttribute('attr');
    expect(el.attr).to.equal('');
    expect(el.hasAttribute('attr')).to.equal(false);
    await Promise.resolve();
    expect(el.shadowRoot?.textContent).to.equal('attr: , disabled: true, count: 0, prop: , state: ');
  });

  it('reads properties', async () => {
    const el: GemDemo = await fixture(html`<gem-demo .prop=${{ value: 'prop' }}></gem-demo>`);
    expect(el.prop).to.deep.equal({ value: 'prop' });
  });

  it('updates properties', async () => {
    const el: GemDemo = await fixture(html`<gem-demo .prop=${{ value: 'prop' }}></gem-demo>`);
    expect(el.renderCount).to.equal(1);
    el.prop = { value: 'asdfasdfdsf' };
    el.prop = { value: 'value' };
    el.prop = { value: 'value' };
    await Promise.resolve();
    expect(el.renderCount).to.equal(2);
    expect(el.prop).to.deep.equal({ value: 'value' });
    expect(el.shadowRoot?.textContent).to.equal('attr: , disabled: false, count: 0, prop: value, state: ');
  });

  it('allows direct state changes only before initEffect', async () => {
    const syncUpdateEle = new GemDemo();
    expect(() => syncUpdateEle.internals.stateList[0]()).to.not.throw();
    document.body.append(syncUpdateEle);
    expect(() => syncUpdateEle.internals.stateList[0]()).to.throw();
  });

  it('updates state', async () => {
    const el: GemDemo = await fixture(html`<gem-demo></gem-demo>`);
    expect(el.renderCount).to.equal(1);
    el.internals.stateList[0]({ value: 'asfasdf' });
    el.internals.stateList[0]({ value: 'state' });
    el.internals.stateList[0]({ value: 'state' });
    await Promise.resolve();
    expect(el.renderCount).to.equal(2);
    expect({ ...el.internals.stateList[0] }).to.deep.equal({ value: 'state' });
    expect(el.shadowRoot?.textContent).to.equal('attr: , disabled: false, count: 0, prop: , state: state');
  });

  it('updates the store', async () => {
    const a = store.a;
    const el: GemDemo = await fixture(html`<gem-demo></gem-demo>`);
    store({ a: ++store.a });
    store({ a: ++store.a });
    expect(store.a).to.equal(a + 2);
    expect(el.renderCount).to.equal(1);
    await Promise.resolve();
    expect(el.renderCount).to.equal(2);
  });
});

@customElement('gem-name-state')
class GemNameStateElement extends GemElement {
  state = createState({ name: 'guest' });

  render() {
    return html`${this.state.name}`;
  }
}

describe('State `name` property', () => {
  it('create and update state', async () => {
    const el: GemNameStateElement = await fixture(html`<gem-name-state></gem-name-state>`);
    expect(el.textContent).to.equal('guest');
    el.state({ name: 'admin' });
    await Promise.resolve();
    expect({ ...el.state }).to.deep.equal({ name: 'admin' });
    expect(el.textContent).to.equal('admin');
  });
});
