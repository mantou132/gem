import { ChildPart, ConditionChain, ElementPart, TemplateInstance, TemplateResult } from '@mantou/gem/lib/lit-html';

import { LIT_PART_END, LIT_PART_START_RE, SSR_HIDDEN, SSR_PROPS, SSR_STYLE, V_ELSE_IF, V_IF } from '../constants';
import { childPartInfo, resolveDirective } from '../directive';
import { getTemplateDigest } from '../hash';

// Root marker and list item opening and closing markers, possibly followed by a template digest (`#digest`) after the start marker.
export function isSSRRoot(node: Node | undefined | null): node is Comment {
  if (node?.nodeType !== Node.COMMENT_NODE) return false;
  const { data } = node as Comment;
  return data === '' || data[0] === '#';
}

export function isSSRStart(node: Node | undefined | null): node is Comment {
  return node?.nodeType === Node.COMMENT_NODE && LIT_PART_START_RE.test((node as Comment).data);
}

export function isSSREnd(node: Node | undefined | null): node is Comment {
  return node?.nodeType === Node.COMMENT_NODE && (node as Comment).data === LIT_PART_END;
}

export function isSSREndEdge(node: Node | undefined | null): node is Comment {
  return node?.nodeType === Node.COMMENT_NODE && (node as Comment).data === '?';
}

// Skip styles inserted before the element
function getSSRRoot(container: Node | null) {
  let node = container?.firstChild;
  while (node?.nodeName === 'STYLE') node = node.nextSibling;
  return isSSRRoot(node) ? node : undefined;
}

// Rendering container of the element's template: ShadowRoot or light DOM element with SSR content
function getTemplateContainer(ele: Element) {
  let node = ele.parentNode;
  while (node && !(node instanceof ShadowRoot) && !getSSRRoot(node)) node = node.parentNode;
  return node;
}

// Elements waiting for parent template hydration, key is the parent template's render container
const pendingElements = new WeakMap<Node, Map<Element, () => void>>();

/**
 * The parent template sets elements with property to be mounted only after parent template hydration. Otherwise, the property is not available during the initial render.
 * For child elements, upgrades occur immediately upon definition. For server-only elements, properties are directly set to server output.
 */
export function deferConnect(ele: Element, connect: () => void) {
  const props = ele.getAttribute(SSR_PROPS);
  if (props === null) return false;
  // Elements in server-only context. Parent template is not hydrated, use server-rendered property
  if (props) {
    ele.removeAttribute(SSR_PROPS);
    Object.assign(ele, JSON.parse(props));
    return false;
  }
  const container = getTemplateContainer(ele);
  // The parent template has been hydrated. Properties set before the upgrade will be retained.
  if (!container || '_$litPart$' in container) {
    ele.removeAttribute(SSR_PROPS);
    return false;
  }
  if (!pendingElements.has(container)) pendingElements.set(container, new Map());
  pendingElements.get(container)!.set(ele, connect);
  return true;
}

let walkerContainer: Node = document;
const walker = document.createTreeWalker(document, NodeFilter.SHOW_COMMENT | NodeFilter.SHOW_ELEMENT, {
  acceptNode: (n) =>
    // Not all child elements within Shadow DOM custom elements are isolated.
    (n.parentNode !== walkerContainer && getSSRRoot(n.parentNode)) || (n as Element).hasAttribute?.(SSR_STYLE)
      ? NodeFilter.FILTER_REJECT
      : NodeFilter.FILTER_ACCEPT,
});

interface IndexedNode {
  node: Node;
  // If it is a child part or a list item, it may have the following:
  endNode?: ChildNode | null;
  childIndexMap?: Map<number, IndexedNode>;
  items?: IndexedNode[];
}

type StackFrame = {
  index: number;
  indexedNode: IndexedNode;
  startNode: Node;
  isItem?: boolean;
};

function buildNodeIndexMap(container: Node) {
  walker.currentNode = container;
  walkerContainer = container;
  const rootIndexNode = { childIndexMap: new Map<number, IndexedNode>(), node: container };
  const stack: StackFrame[] = [{ index: 0, indexedNode: rootIndexNode, startNode: container.firstChild! }];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    // Overflowing beyond the container. The container may not have subsequent sibling nodes, e.g., the last child element within a parent element.
    if (!container.contains(node)) break;
    // Ignore edge comments
    if (isSSREndEdge(node)) continue;

    let frame = stack.at(-1)!;

    // Should be closed and popped from stack when out of range
    while (
      stack.length >= 2 &&
      frame.indexedNode.endNode === undefined &&
      !frame.startNode.parentNode!.contains(node)
    ) {
      frame.indexedNode.endNode = null;
      stack.pop();
      frame = stack.at(-1)!;
    }

    // Root marker or list item opening and closing markers
    if (isSSRRoot(node)) {
      if (stack.length < 2 || node.parentNode !== frame.startNode.parentNode) continue;
      if (frame.isItem) {
        frame.indexedNode.endNode = node as ChildNode;
        stack.pop();
      } else {
        const indexedNode = { node, childIndexMap: new Map<number, IndexedNode>() };
        (frame.indexedNode.items ||= []).push(indexedNode);
        stack.push({ indexedNode, index: 0, startNode: node, isItem: true });
      }
      continue;
    }

    if (isSSRStart(node)) {
      const indexedNode = { node, childIndexMap: new Map<number, IndexedNode>() };
      frame.indexedNode.childIndexMap!.set(frame.index++, indexedNode);
      stack.push({ indexedNode, index: 0, startNode: node });
      continue;
    }

    if (isSSREnd(node)) {
      stack.pop();
      frame.indexedNode.endNode = node as ChildNode;
      continue;
    }

    frame.indexedNode.childIndexMap!.set(frame.index++, { node });
  }
  return stack[0].indexedNode.childIndexMap!;
}

const ATTRIBUTE_PART = 1;
export const CHILD_PART = 2;
const ELEMENT_PART = 6;

const rawTextBindingCache = new WeakMap<object, boolean>();

// When bound, lit appends a marker comment at the end of raw-text elements.
function hasRawTextBinding(template: any) {
  let result = rawTextBindingCache.get(template);
  if (result === undefined) {
    result = [...template.el.content.querySelectorAll('script,style,textarea,title')].some(
      (e: Element) => e.lastChild?.nodeType === Node.COMMENT_NODE,
    );
    rawTextBindingCache.set(template, result);
  }
  return result;
}

export interface HydrationMismatch {
  /** The node containing content re-rendered by the client */
  node: Node;
  reason: 'template' | 'raw-text';
  /** Client's template */
  template: string;
}

/** The container for server-side rendered content (ShadowRoot or light DOM element), with the value being the positions that differ from server-side rendering. */
export const hydrated = new WeakMap<Node, HydrationMismatch[]>();

// In a hydrating container and at a position inconsistent with the server end
let mismatches: HydrationMismatch[] = [];

function clearMismatch(part: ChildPart, value: TemplateResult, reason: HydrationMismatch['reason']) {
  mismatches.push({ node: part.parentNode, reason, template: value.strings.join('${…}') });
  (part as any)._$clear();
}

// Pre-set `_$committedValue` based on SSR content so existing nodes are reused during rendering.
function hydrateChildPart(part: ChildPart, value: unknown, indexedNode: IndexedNode) {
  // Same as in server-side rendering, use the `render` instruction result.
  value = resolveDirective(value, childPartInfo);
  if (value instanceof TemplateResult) {
    // Inconsistent template between server and client rendering (e.g., relying on browser environment or serving `@fallback` content).
    // Remove server-side content. Render on the client side.
    if (!(part.startNode as Comment).data.endsWith(`#${getTemplateDigest(value)}`)) {
      console.warn('gem-ssr: hydration template mismatch', part.parentNode);
      clearMismatch(part, value, 'template');
      return;
    }
    const template = (part as any)._$getTemplate(value);
    // Bound elements in raw-text have no marker in SSR content, causing index mismatches, and are rendered on the client side.
    if (hasRawTextBinding(template)) {
      console.warn('gem-ssr: bindings inside raw-text elements cannot be hydrated', part.parentNode);
      clearMismatch(part, value, 'raw-text');
      return;
    }
    part._$committedValue = buildInstance(template, part, value.values, indexedNode.childIndexMap!);
  } else if (Array.isArray(value)) {
    part._$committedValue = (indexedNode.items || []).map((item, index) => {
      const itemPart = new ChildPart(item.node as ChildNode, item.endNode!, part, part.options);
      hydrateChildPart(itemPart, value[index], item);
      return itemPart;
    });
  } else {
    // Records SSR output text. Updated when values differ.
    const text = part.startNode!.nextSibling;
    if (text instanceof Text) part._$committedValue = text.data;
  }
}

function buildInstance(template: any, parent: ChildPart, values: unknown[], nodeIndexMap: Map<number, IndexedNode>) {
  const instance = new TemplateInstance(template, parent);
  const { options } = parent;
  const ifMap = new Map<Element, number>();
  const elseIfMap = new Map<Element, number>();
  // Like `TemplateInstance._update`, multi-valued attributes will occupy multiple values.
  let valueIndex = 0;
  instance._$parts = template.parts.map((templatePart: any, partIndex: number) => {
    const indexedNode = nodeIndexMap.get(templatePart.index)!;
    const { node, endNode = null } = indexedNode;
    const index = valueIndex;
    valueIndex += templatePart.strings ? templatePart.strings.length - 1 : 1;
    if (templatePart.type === CHILD_PART) {
      const part = new ChildPart(node as ChildNode, endNode, instance, options);
      hydrateChildPart(part, values[index], indexedNode);
      return part;
    }
    if (templatePart.type === ATTRIBUTE_PART) {
      if (templatePart.name === V_IF) ifMap.set(node as Element, partIndex);
      if (templatePart.name === V_ELSE_IF) elseIfMap.set(node as Element, partIndex);
      return new templatePart.ctor(node as Element, templatePart.name, templatePart.strings, instance, options);
    }
    if (templatePart.type === ELEMENT_PART) {
      return new ElementPart(node as Element, instance, options);
    }
  });

  // Build the conditional chain similarly to `TemplateInstance._clone`
  ifMap.forEach((idx, element) => {
    const chain = new ConditionChain(element, idx);
    instance._$conditions.push(chain);
    let ele: Element | null = element;
    while ((ele = ele.nextElementSibling)) {
      const pos = elseIfMap.get(ele);
      if (pos === undefined) break;
      chain.push(ele, pos);
    }
    for (const { ele } of chain.list) {
      const style = ele.getAttribute(SSR_HIDDEN);
      if (style === null) continue;
      ele.removeAttribute(SSR_HIDDEN);
      style ? ele.setAttribute('style', style) : ele.removeAttribute('style');
    }
  });
  return instance;
}

/** Returns `true` to indicate the server-rendered content has been hydrated. */
export function hydrateContainer(result: TemplateResult, container: HTMLElement | DocumentFragment) {
  if ('_$litPart$' in container) return false;

  const rootStartNode = getSSRRoot(container);
  if (!rootStartNode) return false;

  // SSR's styled output is re-applied by the client.
  while (container.firstChild !== rootStartNode) container.firstChild!.remove();
  const rootPart = new ChildPart(rootStartNode, null, undefined, {});
  (container as any)._$litPart$ = rootPart;
  mismatches = [];
  hydrateChildPart(rootPart, result, { node: container, childIndexMap: buildNodeIndexMap(container) });
  hydrated.set(container, mismatches);
  // Bind events, set property, remove hidden branches
  rootPart._$setValue(result);
  pendingElements.get(container)?.forEach((connect, ele) => {
    ele.removeAttribute(SSR_PROPS);
    if (ele.isConnected) connect();
  });
  pendingElements.delete(container);
  return true;
}
