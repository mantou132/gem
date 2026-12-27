/**
 * Move child nodes to `target` (default `document.head`), marking them with start and end comment nodes.
 * Move or remove `target` together when changing `target` or unmounting.
 *
 * Effects are not executed during server-side rendering. They are triggered after hydration on the client, using `getLogicalParent` to locate the reflect element from the moved node.
 */

import { attribute, effect, property, willMount } from '../../lib/decorators';
import { GemElement } from '../../lib/reactive';

const START = 'gem-reflect-start';
const END = 'gem-reflect-end';

const createReflectFragmentTag = (tag: string) => new Comment(tag);

const getReflectFragment = (startNode: Comment) => {
  const result: ChildNode[] = [];
  let node: ChildNode | null = startNode;
  while (node) {
    result.push(node);
    if (node.nodeValue === END) break;
    node = node.nextSibling;
  }
  return result;
};

// Move to the target element and the reflect element corresponding to the fragment start comment. When traversing upward, skip the reflect element.
const targets = new WeakSet<Node>();
const startNodes = new WeakMap<Node, GemReflectElement>();

// Scan backward for the opening marker. A closing marker from another fragment ends the search.
const getReflectElement = (node: Node) => {
  for (let n = node.previousSibling; n; n = n.previousSibling) {
    const ele = startNodes.get(n);
    if (ele) return ele;
    if (n.nodeValue === END) return;
  }
};

/**
 * The logical parent element of a node: the node moved by reflect is the reflect element. The topmost node in the ShadowRoot is the host, all others are parent elements.
 */
export function getLogicalParent(node: Node): Element | null {
  const parent = node.parentNode;
  if (parent && targets.has(parent)) {
    const ele = getReflectElement(node);
    if (ele) return ele;
  }
  return parent instanceof ShadowRoot ? parent.host : node.parentElement;
}

export class GemReflectElement extends GemElement {
  @attribute method: 'prepend' | 'append';

  @property target: HTMLElement = document.head;

  get #method() {
    return this.method || 'append';
  }

  @willMount()
  #init = () => {
    this.hidden = true;
  };

  #startNode = createReflectFragmentTag(START);
  #endNode = createReflectFragmentTag(END);
  #childNodes: undefined | ChildNode[];

  @effect((i) => [i.target])
  #changeTarget = () => {
    targets.add(this.target);
    startNodes.set(this.#startNode, this);
    (this.#childNodes || [this.#startNode, ...this.childNodes, this.#endNode]).forEach((node, index, arr) => {
      const prev = arr[index - 1];
      if (prev) {
        prev.after(node);
      } else {
        this.target[this.#method](node);
      }
    });
    return () => {
      this.#childNodes = getReflectFragment(this.#startNode);
      this.#childNodes.forEach((node) => node.remove());
    };
  };
}
