import type { Path } from '../store';

declare function inspect(arg: any): void;
declare let $0: any;

export const inspectValue = (path: Path, token: string) => {
  const value = window.__GEM_DEVTOOLS__PRELOAD__.readProp(path);
  if (value instanceof Element || value instanceof CharacterData) {
    let element = value;
    if (element instanceof HTMLSlotElement) {
      // Supports only inspecting the first allocated element.
      element = element.assignedElements()[0] || value;
    }
    inspect(element);
  } else if (typeof value === 'object') {
    // chrome inspect(object) bug?
    const symbol = Object.getOwnPropertySymbols(value)[0];
    if (symbol && symbol.toString() === token) {
      // stylesheet
      console.log(value[symbol].getStyle($0));
    } else {
      console.log(value);
    }
  } else {
    console.dir(value);
    inspect(value);
  }
};
