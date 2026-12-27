/**
 * Gem features beyond standard HTMLElement behavior
 * - Asynchronous rendering
 * - Light DOM custom elements
 * - Lifecycle hooks, effects, and memoization
 * - Element subclasses
 * - Elements without rendered content
 */

import {
  adoptedStyle,
  async,
  attribute,
  connectStore,
  customElement,
  effect,
  emitter,
  mounted,
  property,
  shadow,
} from '../../lib/decorators';
import type { Metadata } from '../../lib/element';
import { createRef, createState, css, GemElement, html } from '../../lib/element';
import { createStore } from '../../lib/store';
import { expect, fixture, nextFrame } from '../utils';

const store = createStore({
  a: 1,
});

@connectStore(store)
@async()
@shadow()
@customElement('async-gem-demo')
class AsyncGemDemo extends GemElement {
  #state = createState({ a: 0 });
  renderCount = 0;
  render() {
    this.renderCount++;
    return null;
  }
}

describe('Asynchronous Gem elements', () => {
  it('updates asynchronous Gem elements', async () => {
    const el: AsyncGemDemo = await fixture(html`<async-gem-demo></async-gem-demo>`);
    expect(el.renderCount).to.equal(1);
    store({ a: ++store.a });
    el.internals.stateList[0]({ a: ++(el.internals.stateList[0] as any).a });
    await nextFrame();
    expect(el.renderCount).to.equal(2);
    await nextFrame();
    expect(el.renderCount).to.equal(2);
  });
});

const lightStyle = css`
  div {
    font-size: 18.1px;
  }
`;

@customElement('light-gem-demo')
@adoptedStyle(lightStyle)
class LightGemDemo extends GemElement {
  render() {
    return html`<div>hi</div>`;
  }
}
describe('Light DOM elements', () => {
  it('renders Gem elements in the light DOM', async () => {
    const el0: LightGemDemo = await fixture(html`<div></div>`);
    const el1: LightGemDemo = await fixture(html`<light-gem-demo></light-gem-demo>`);
    const el2: LightGemDemo = await fixture(html`<light-gem-demo></light-gem-demo>`);
    expect(el1.shadowRoot).to.equal(null);
    expect(el1.innerHTML.includes('hi')).to.equal(true);
    expect(getComputedStyle(el0).fontSize).not.to.equal('18.1px');
    expect(getComputedStyle(el2.firstElementChild!).fontSize).to.equal('18.1px');
    el1.remove();
    await Promise.resolve();
    expect(getComputedStyle(el2.firstElementChild!).fontSize).to.equal('18.1px');
    el2.remove();
    // Styles are executed at the end of the queue.
    await Promise.resolve();
    expect(getComputedStyle(el0).fontSize).not.to.equal('18.1px');
  });
});

const scopeStyle = css`
  p {
    text-decoration: underline;
  }
`;

@customElement('scope-child-demo')
class _ScopeChildDemo extends GemElement {
  render() {
    return html`<p>child</p>`;
  }
}

@customElement('scope-gem-demo')
@adoptedStyle(scopeStyle)
class ScopeGemDemo extends GemElement {
  render() {
    return html`<p>own</p><article><p>nested</p></article><scope-child-demo></scope-child-demo>`;
  }
}

@customElement('closed-gem-demo')
@adoptedStyle(css`
  div {
    color: rgb(255, 0, 0);
  }
`)
@shadow({ mode: 'closed' })
class ClosedGemDemo extends GemElement {
  render() {
    return html`<div>closed</div>`;
  }
}

describe('Style scoping', () => {
  it('keeps light DOM styles out of child elements with their own templates', async () => {
    const el: ScopeGemDemo = await fixture(html`<scope-gem-demo></scope-gem-demo>`);
    const decoration = (selector: string) => getComputedStyle(el.querySelector(selector)!).textDecorationLine;
    expect(decoration(':scope > p')).to.equal('underline');
    expect(decoration('article > p')).to.equal('underline');
    expect(decoration('scope-child-demo > p')).to.equal('none');
  });
  it('closed Shadow DOM', async () => {
    const el: ClosedGemDemo = await fixture(html`<closed-gem-demo></closed-gem-demo>`);
    expect(el.shadowRoot).to.equal(null);
    const div = el.internals.shadowRoot!.querySelector('div')!;
    expect(getComputedStyle(div).color).to.equal('rgb(255, 0, 0)');
  });
});

@customElement('effect-ref-demo')
class EffectRefDemo extends GemElement {
  #state = createState({ hidden: false });
  ref = createRef<HTMLTextAreaElement>();
  values: (HTMLTextAreaElement | undefined)[] = [];

  @effect((i) => [i.ref.value])
  #observe = ([ele]: [HTMLTextAreaElement | undefined]) => {
    this.values.push(ele);
  };

  toggle = () => this.#state({ hidden: !this.#state.hidden });

  render() {
    return this.#state.hidden ? null : html`<textarea ${this.ref}></textarea>`;
  }
}

describe('Effects with ref dependencies', () => {
  it('reruns the effect when the referenced element is recreated', async () => {
    const el: EffectRefDemo = await fixture(html`<effect-ref-demo></effect-ref-demo>`);
    const [first] = el.values;
    expect(first).to.be.instanceOf(HTMLTextAreaElement);
    // ref is not cleared upon element removal and retains the last element
    el.toggle();
    await nextFrame();
    expect(el.ref.value).to.equal(first);
    expect(el.values).to.eql([first]);
    el.toggle();
    await nextFrame();
    expect(el.values.length).to.equal(2);
    expect(el.values[1]).to.be.instanceOf(HTMLTextAreaElement);
    expect(el.values[1]).not.to.equal(first);
  });
});

class LifecycleGemElement extends GemElement {
  @attribute appTitle = 'default';
  @attribute appTitle2 = 'default2';
  refInConstructor?: HTMLElement;

  divRef = createRef<HTMLDivElement>();

  constructor(appTitle: string, appTitle2: string) {
    super();
    // Field initialization takes precedence over the constructor.
    this.appTitle = appTitle ?? this.appTitle;
    this.appTitle2 = appTitle2 ?? this.appTitle2;
    this.effect(
      () => {
        this.refInConstructor = this.divRef.value;
      },
      () => [],
    );
  }
  renderCount = 0;
  mountedCount = 0;
  unmountedCount = 0;

  @mounted()
  #init = () => {
    this.mountedCount++;
    return () => {
      this.renderCount = 0;
      this.unmountedCount++;
    };
  };

  render() {
    this.renderCount++;
    return html`<div ${this.divRef}></div>`;
  }
}
describe('Gem element lifecycle', () => {
  it('mounted/unmounted', async () => {
    const el: LifecycleGemElement = await fixture(html`<lifecycle-gem-demo></lifecycle-gem-demo>`);
    // test #isMounted
    customElements.define('lifecycle-gem-demo', LifecycleGemElement);
    await Promise.resolve();
    expect(!!el.refInConstructor).to.equal(true);
    expect(el.renderCount).to.equal(1);
    el.remove();
    expect(el.renderCount).to.equal(0);
  });
  it('initializes elements', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    container.innerHTML = '<lifecycle-gem-demo app-title="title"></lifecycle-gem-demo>';
    const el = container.firstElementChild as LifecycleGemElement;
    expect(el.appTitle).to.equal('title');
    expect(el.renderCount).to.equal(1);
    const clone = el.cloneNode() as LifecycleGemElement;
    expect(clone.appTitle).to.equal('title');

    const el2 = new LifecycleGemElement('', '2');
    expect(el2.appTitle).to.equal('');
    expect(el2.appTitle2).to.equal('2');
    expect(el2.renderCount).to.equal(0);
    container.append(el2);
    expect(el2.renderCount).to.equal(1);

    // disconnectedCallback, connectedCallback
    container.append(el2);
    await Promise.resolve();
    expect(el2.mountedCount).to.equal(1);
    expect(el2.renderCount).to.equal(1);
    el2.remove();
    expect(el2.mountedCount).to.equal(1);
    expect(el2.unmountedCount).to.equal(1);
    expect(el2.renderCount).to.equal(0);
    container.append(el2);
    await Promise.resolve();
    expect(el2.mountedCount).to.equal(2);
    expect(el2.unmountedCount).to.equal(
      1,
      'Do not execute cleanup functions that have already been executed when remounting',
    );
    expect(el2.renderCount).to.equal(1);
    el2.update();
    el2.update();
    await Promise.resolve();
    expect(el2.renderCount).to.equal(2);

    const el3 = new LifecycleGemElement('test1', 'test2');
    expect(el3.appTitle).to.equal('test1');
    expect(el3.appTitle2).to.equal('test2');
    expect(el3.renderCount).to.equal(0);
    // Updating before mounting will not cause unnecessary re-renders after mounting.
    el3.update();
    el3.appTitle = 'test3';
    container.append(el3);
    expect(el3.renderCount).to.equal(1);
    await Promise.resolve();
    expect(el3.renderCount).to.equal(1);
  });
});

@customElement('effect-gem-demo')
class EffectGemDemo extends GemElement {
  @attribute attr = 'a';
  @property prop = {};
  effectCallCount = 0;
  hasConstructorEffect = false;
  compareCount = 0;
  constructor() {
    super();
    this.effect(
      () => {
        this.hasConstructorEffect = true;
        this.effectCallCount++;
        return () => (this.hasConstructorEffect = false);
      },
      () => {
        this.compareCount++;
        return [this.attr, this.prop];
      },
    );
  }
  @mounted()
  #mounted = () => {
    this.effect(
      (_arr) => {
        this.effectCallCount++;
        return () => (this.effectCallCount = 0);
      },
      () => [],
    );
    this.effect(() => {
      this.effectCallCount++;
    });
  };
}
describe('Gem element effects', () => {
  it('tracks the current value', async () => {
    const el: EffectGemDemo = await fixture(html`<effect-gem-demo></effect-gem-demo>`);
    expect(el.compareCount).to.equal(1);
    expect(el.effectCallCount).to.equal(3);
    el.attr = 'b';
    el.prop = {};
    await nextFrame();
    expect(el.effectCallCount).to.equal(5);

    let oldV: string | undefined = '';
    let newV: string | undefined = '';
    el.effect(
      ([n], [o]: string[] = []) => {
        oldV = o;
        newV = n;
      },
      () => [el.attr],
    );
    expect(oldV).to.equal(undefined);
    expect(newV).to.equal('b');
    el.attr = 'n';
    await nextFrame();
    expect(oldV).to.equal('b');
    expect(newV).to.equal('n');

    el.remove();
    expect(el.effectCallCount).to.equal(0);
    expect(el.hasConstructorEffect).to.equal(false);
    document.body.append(el);
    await Promise.resolve();
    expect(el.hasConstructorEffect).to.equal(true);
  });
});

@customElement('memo-gem-demo')
class MemoGemDemo extends GemElement {
  @attribute attr = 'a';
  @property prop = {};
  memoNum = 0;
  constructor() {
    super();
    this.memo(
      () => (this.memoNum += 1),
      () => [this.attr, this.prop],
    );
    this.memo(
      (_arr) => {
        this.memoNum += 2;
      },
      () => [],
    );
    this.memo(() => {
      this.memoNum += 4;
    });
  }
}
describe('gem element Memo', () => {
  it('tracks the current value', async () => {
    const el: MemoGemDemo = await fixture(html`<memo-gem-demo></memo-gem-demo>`);
    expect(el.memoNum).to.equal(7);
    el.attr = 'b';
    el.prop = {};
    await nextFrame();
    expect(el.memoNum).to.equal(12);

    el.update();
    await Promise.resolve();
    expect(el.memoNum).to.equal(16);

    document.body.append(el);
    expect(el.memoNum).to.equal(16);

    el.remove();
    await Promise.resolve();
    document.body.append(el);
    expect(el.memoNum).to.equal(23);
  });
});

@customElement('i-gem')
@shadow()
class I extends GemElement {
  @attribute appTitle = 'string';
  @property appData = { a: 1 };
  @emitter sayHi = () => {
    window.name += '1';
  };
}
@customElement('inherit-gem')
class InheritGem extends I {
  @attribute appTitle = '1';
  @attribute appTitle2 = '2';
}

@customElement('inherit-gem1')
class InheritGem1 extends I {}

describe('Gem element inheritance', () => {
  it('inherits static fields', async () => {
    new I();
    new InheritGem(); // Trigger custom initialization function of decorator
    const metadata: Metadata = Reflect.get(InheritGem, Symbol.metadata);
    expect(metadata.observedAttributes).to.eql(['app-title', 'app-title2']);

    new InheritGem1(); // Trigger custom initialization function of decorator
    const metadata1: Metadata = Reflect.get(InheritGem1, Symbol.metadata);
    expect(metadata1.observedAttributes).to.eql(['app-title']);
  });
  it('inherits attributes, properties, and emitters', async () => {
    const name = window.name;
    const el: InheritGem = await fixture(html`<inherit-gem></inherit-gem>`);
    /**
     * NOTE: Default values cannot be overridden; they can be redefined in the `constructor`.
     *
     * Reason:
     *
     * When executing decorators, the previously set prop values must be preserved. Thus, prop field default values cannot override them, and the behavior of attr and prop should be made consistent.
     * Hard to distinguish whether attr is set in the base class or specified in the template.
     */
    expect(el.appTitle).to.equal('string');
    expect(el.appTitle2).to.equal('2');
    expect(el.appData.a).to.equal(1);
    el.appTitle = 'b';
    el.appData = { a: 2 };
    expect(el.appTitle).to.equal('b');
    expect(el.appData.a).to.equal(2);
    el.addEventListener('say-hi', () => {
      window.name += '2';
    });
    el.sayHi();
    await Promise.resolve();
    expect(window.name).to.equal(`${name}21`);
  });
  it('observes attributes set with setAttribute on a derived element', async () => {
    const el: InheritGem1 = await fixture(html`<inherit-gem1></inherit-gem1>`);
    el.setAttribute('app-title', 'c');
    expect(el.appTitle).to.equal('c');
    const el1: InheritGem = await fixture(html`<inherit-gem></inherit-gem>`);
    el1.setAttribute('app-title2', 'd');
    el1.setAttribute('app-title', 'e');
    expect(el1.appTitle2).to.equal('d');
    expect(el1.appTitle).to.equal('e');
  });
});
@customElement('render-empty')
@shadow()
class RenderEmpty extends GemElement {
  render() {
    return undefined;
  }
}
describe('gem element render undefined', () => {
  it('Render undefined', async () => {
    const e: RenderEmpty = await fixture(html`<inherit-gem></inherit-gem>`);
    const innerHTML = '<div></div>';
    e.shadowRoot!.innerHTML = innerHTML;
    e.update();
    expect(e.shadowRoot!.innerHTML).to.equal(innerHTML);
  });
});
