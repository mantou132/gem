import { css, SheetToken } from '../lib/element';
import {
  absoluteLocation,
  classMap,
  createPath,
  exportPartsMap,
  LinkedList,
  matchPath,
  QueryString,
  raw,
  styled,
  styleMap,
} from '../lib/utils';
import { expect } from './utils';

declare global {
  interface CSSRuleList {
    // only test style rule
    item(index: number): CSSStyleRule;
  }
}

describe('Utilities', () => {
  it('matchPath', () => {
    expect(matchPath('/games', '/games')).to.deep.equal({});
    expect(matchPath('/games', '/Games')).to.equal(null);
    expect(matchPath('/game/:gid/', '/game/42')).to.deep.equal({ gid: '42' });
    expect(matchPath('/a/*/:b/*', '/a/x/y/42/z')).to.deep.equal({ 0: 'x/y', b: '42', 1: 'z' });
    expect(matchPath('*', '/a/b')).to.deep.equal({ 0: '/a/b' });
  });

  it('createPath: replaces parameters and wildcards in one pass without re-encoding values', () => {
    const params = { id: ':id2', id2: '$&', 0: 'a/b', 1: 'c' };
    expect(createPath('/:id/*/:id2/*', params)).to.equal('/:id2/a/b/$&/c');
    expect(createPath('/:id.json', params)).to.equal('/:id2.json');
    const matched = matchPath('/old/:name', '/old/a%20b')!;
    expect(createPath('/new/:name', matched)).to.equal('/new/a%20b');
  });

  it('absoluteLocation', () => {
    expect(absoluteLocation('/a', '/a/b')).to.equal('/a/b');
    expect(absoluteLocation('/a/c', './b')).to.equal('/a/b');
    expect(absoluteLocation('/a/c/d', '../b')).to.equal('/a/b');
    expect(absoluteLocation('/a/c/d', '../b?a=a#a')).to.equal('/a/b?a=a#a');
    expect(absoluteLocation('/a/c/d', '../b?a=测试#测试#')).to.equal('/a/b?a=%E6%B5%8B%E8%AF%95#测试#');
  });
  it('LinkedList', () => {
    const linkedList = new LinkedList<() => void>();
    let countAtStart = 0;
    let countAtPause = 0;
    linkedList.addEventListener('start', () => (countAtStart = linkedList.size));
    linkedList.addEventListener('end', () => (countAtPause = linkedList.size));
    const fun1 = () => 1;
    const fun2 = () => 2;
    linkedList.add(fun1);
    linkedList.add(fun2);
    expect(linkedList.first?.value).to.equal(fun1);
    expect(linkedList.last?.value).to.equal(fun2);
    expect(linkedList.find(fun1)).to.equal(linkedList.first);
    expect(linkedList.find(fun2)).to.equal(linkedList.last);
    expect(linkedList.find(fun1)?.next).to.equal(linkedList.last);
    const subLinked = new LinkedList();
    subLinked.add(fun1);
    subLinked.add(fun2);
    expect(linkedList.isSuperLinkOf(subLinked)).to.equal(true);
    expect(new LinkedList().isSuperLinkOf(subLinked)).to.equal(false);
    expect(subLinked.isSuperLinkOf(new LinkedList())).to.equal(true);

    // `allowGap` permits skipping nodes in the superset.
    const withGap = new LinkedList();
    const a = () => 'a';
    const b = () => 'b';
    const c = () => 'c';
    const d = () => 'd';
    withGap.add(a);
    withGap.add(b);
    withGap.add(c);
    withGap.add(d);
    const gapSub = new LinkedList();
    gapSub.add(a);
    gapSub.add(c);
    gapSub.add(d);
    expect(withGap.isSuperLinkOf(gapSub)).to.equal(false);
    expect(withGap.isSuperLinkOf(gapSub, true)).to.equal(true);
    expect(gapSub.isSuperLinkOf(withGap, true)).to.equal(false);
    // Not a superset if order differs
    const reordered = new LinkedList();
    reordered.add(a);
    reordered.add(d);
    reordered.add(b);
    expect(withGap.isSuperLinkOf(reordered, true)).to.equal(false);

    linkedList.delete(fun2);
    expect(linkedList.size).to.equal(1);
    linkedList.add(fun2);
    linkedList.add(fun1);
    expect(linkedList.size).to.equal(2);
    expect(linkedList.get()).to.equal(fun2);
    expect(linkedList.get()).to.equal(fun1);
    expect(linkedList.size).to.equal(0);
    expect(linkedList.get()).to.equal(undefined);
    expect(countAtStart).to.equal(0);
    expect(countAtPause).to.equal(0);
  });
  it('QueryString', () => {
    expect(new QueryString(undefined).toString()).to.equal('');
    const query = new QueryString('a=1&b=2');
    expect(query.toJSON()).to.equal('?a=1&b=2');
    expect(query.toString()).to.equal('?a=1&b=2');
    expect(query.get('a')).to.equal('1');
    query.concat('c=3');
    expect(query.get('c')).to.equal('3');
    query.concat({ d: 4 });
    expect(query.toString()).to.equal('?a=1&b=2&c=3&d=4');
    query.setAny('obj', { a: 1, b: 2 });
    expect(query.getAny('obj')).to.deep.equal({ a: 1, b: 2 });
    expect(query.getAnyAll('obj')).to.deep.equal([{ a: 1, b: 2 }]);
    query.setAny('obj', [{ a: 1, b: 2 }]);
    expect(query.getAny('obj')).to.deep.equal({ a: 1, b: 2 });
    expect(query.getAnyAll('obj')).to.deep.equal([{ a: 1, b: 2 }]);
    expect(new QueryString({ a: '1' }).toString()).to.equal('?a=1');
    expect(new QueryString(query).toString()).to.equal(query.toString());
  });
  it('css', () => {
    const cssSheet = css`
      div {
        background: red;
      }
    `;
    const rules = cssSheet[SheetToken].getStyle().cssRules;
    expect(rules.item(0).selectorText).to.equal('div');
    expect(rules.item(0).style.background).to.equal('red');
    const bodyStyleSheet = cssSheet[SheetToken].getStyle(document.body);
    expect(bodyStyleSheet.cssRules.item(0).cssText.startsWith('@scope (body)')).to.true;
    expect(bodyStyleSheet).to.equal(bodyStyleSheet);
    expect(bodyStyleSheet).not.to.equal(cssSheet[SheetToken].getStyle(document.documentElement));
    // Preserve light DOM scope during update.
    cssSheet[SheetToken].setContent('div { color: blue; }');
    cssSheet[SheetToken].updateStyle();
    expect(bodyStyleSheet.cssRules.item(0).cssText.startsWith('@scope (body)')).to.true;
    expect(bodyStyleSheet.cssRules.item(0).cssText).to.include('blue');
    expect(cssSheet[SheetToken].getStyle().cssRules.item(0).style.color).to.equal('blue');
  });
  it('raw/css', () => {
    const title: any = undefined;
    expect(raw`<div title="${title}" class="${0}"></div>`).to.equal('<div title="" class="0"></div>');
    expect(raw`<div>${'str'}</div>`).to.equal('<div>str</div>');
  });
  it('styled', () => {
    const cssSheet = css({
      $: styled``,
      scroll: styled`
        background: red;
        &:hover * {
          background: blue;
        }
      `,
    });
    expect(cssSheet.scroll.startsWith('scroll')).to.true;
    const rules = cssSheet[SheetToken].getStyle().cssRules;
    expect(rules.item(0).selectorText).to.equal(':where(&:not([hidden])), :host(:where(:not([hidden])))');
    expect(rules.item(1).selectorText.startsWith('.scroll')).to.true;
    expect(rules.item(1).style.background).to.equal('red');
    expect(rules.item(1).cssRules.item(0).selectorText).to.equal('&:hover *');
    expect(rules.item(1).cssRules.item(0).style.background).to.equal('blue');
    // Keys containing `-` are preserved as-is and can be used to extend class names from other style sheets.
    const extended = css({ [cssSheet.scroll]: styled`font-weight: bold;` });
    expect(extended[cssSheet.scroll]).to.equal(cssSheet.scroll);
    expect(extended[SheetToken].getStyle().cssRules.item(0).selectorText).to.equal(`.${cssSheet.scroll}`);
  });
  it('styleMap/classMap/exportPartsMap', () => {
    expect(styleMap({ '--x': '1px', fontSize: '14px', content: `'*'` })).to.equal(
      `;--x:1px;font-size:14px;content:'*';`,
    );
    expect(classMap({ foo: true, content: false })).to.equal(` foo `);
    expect(exportPartsMap({ foo: 'bar', content: 'content', false: false })).to.equal(`,foo:bar,content,`);
    expect(exportPartsMap({ foo: 'bar', content: true })).to.equal(`,foo:bar,content,`);
  });
});
