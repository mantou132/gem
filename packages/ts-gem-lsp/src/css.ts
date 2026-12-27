import type {
  Color,
  ColorInformation,
  ColorPresentation,
  CompletionList,
  DocumentSymbol,
  Hover,
  Node,
} from '@mantou/vscode-css-languageservice';
import { getCSSLanguageService, NodeType, TextDocument, updateTags } from '@mantou/vscode-css-languageservice';
import { doComplete as doEmmetComplete } from '@mantou/vscode-emmet-helper';
import type { Diagnostic, FoldingRange, Range } from 'typescript/vscode';

import type { GemConfiguration } from './configuration';
import type { VirtualDocument } from './template';
import { translateCompletionList, translateDocumentSymbol, translateFoldingRange, translateHover } from './translate';

const SOURCE = 'gem';

export class CssService {
  #ls = getCSSLanguageService();

  parse(vDoc: VirtualDocument) {
    return this.#ls.parseStylesheet(vDoc.doc);
  }
  #getConfig: () => GemConfiguration;

  constructor(getConfig: () => GemConfiguration) {
    this.#getConfig = getConfig;
  }

  /** Custom element completion for tag selectors */
  complete(vDoc: VirtualDocument, offset: number, tags: string[]): CompletionList {
    updateTags(tags);
    const position = vDoc.toVirtualPosition(offset);
    const stylesheet = this.#ls.parseStylesheet(vDoc.doc);
    let emmet: CompletionList | undefined;
    const onCssProperty = () => (emmet = doEmmetComplete(vDoc.doc, position, 'css', this.#getConfig().emmet));
    this.#ls.setCompletionParticipants([{ onCssProperty }]);
    const list = this.#ls.doComplete(vDoc.doc, position, stylesheet);
    return translateCompletionList(vDoc, offset, { ...list, items: [...list.items, ...(emmet?.items ?? [])] });
  }

  hover(vDoc: VirtualDocument, offset: number): Hover | null {
    const stylesheet = this.#ls.parseStylesheet(vDoc.doc);
    const hover = this.#ls.doHover(vDoc.doc, vDoc.toVirtualPosition(offset), stylesheet, {
      documentation: true,
      references: true,
    });
    return translateHover(vDoc, hover);
  }

  diagnostics(vDoc: VirtualDocument): Diagnostic[] {
    const stylesheet = this.#ls.parseStylesheet(vDoc.doc);
    const strictDiagnostics = this.#getConfig().strict ? this.#checkScopeDisplay(vDoc, stylesheet as Node) : [];
    return [...strictDiagnostics, ...this.#validate(vDoc, stylesheet)];
  }

  /** Setting `display` on a host selector will override the `hidden` attribute. */
  #checkScopeDisplay(vDoc: VirtualDocument, stylesheet: Node): Diagnostic[] {
    const scopeSelectors = new Set([':host', ':scope', '&']);
    return stylesheet.getChildren().flatMap((rule) => {
      if (rule.type !== NodeType.Ruleset) return [];
      const [selectors, declarations] = rule.getChildren();
      const selectorText = selectors?.getText() ?? '';
      if (!selectors?.getChildren().every((s) => scopeSelectors.has(s.getText()))) return [];
      return (declarations?.getChildren() ?? []).flatMap((decl) => {
        const [property] = decl.getChildren();
        if (property?.getText() !== 'display') return [];
        const range = { start: vDoc.doc.positionAt(property.offset), end: vDoc.doc.positionAt(property.end) };
        return [
          {
            range: vDoc.toRange(range),
            severity: 2,
            source: SOURCE,
            message: `Do not set 'display' directly in '${selectorText}', which will cause the 'hidden' attribute to be unavailable`,
          } satisfies Diagnostic,
        ];
      });
    });
  }

  #validate(vDoc: VirtualDocument, stylesheet: ReturnType<typeof this.parse>): Diagnostic[] {
    return this.#ls.doValidation(vDoc.doc, stylesheet).map(({ message, range, code }) => ({
      range: vDoc.toRange(range),
      severity: 2,
      code: typeof code === 'string' || typeof code === 'number' ? code : undefined,
      source: SOURCE,
      message,
    }));
  }

  /** Class and ID selectors: class names do not include `.`; ID names include `#`; position refers to offset in the virtual document. */
  classIdSelectors(vDoc: VirtualDocument) {
    const result: { name: string; start: number; end: number }[] = [];
    const visit = (node: Node) => {
      if (node.type === NodeType.IdentifierSelector || node.parent?.type === NodeType.ClassSelector) {
        result.push({ name: node.getText(), start: node.offset, end: node.end });
      }
      node.getChildren().forEach(visit);
    };
    visit(this.#ls.parseStylesheet(vDoc.doc) as Node);
    return result;
  }

  /** Class selector or ID selector at the cursor position */
  selectorAt(vDoc: VirtualDocument, offset: number) {
    const vOffset = vDoc.doc.offsetAt(vDoc.toVirtualPosition(offset));
    return this.classIdSelectors(vDoc).find(({ start, end }) => vOffset >= start && vOffset <= end);
  }

  /** Element selector, position is the range in the source file */
  elementSelectors(vDoc: VirtualDocument, tag: string): Range[] {
    const ranges: Range[] = [];
    const visit = (node: Node) => {
      if (node.type === NodeType.ElementNameSelector && node.getText() === tag) {
        ranges.push(vDoc.toRange({ start: vDoc.doc.positionAt(node.offset), end: vDoc.doc.positionAt(node.end) }));
      }
      node.getChildren().forEach(visit);
    };
    visit(this.parse(vDoc) as Node);
    return ranges;
  }

  #nodeAt(vDoc: VirtualDocument, offset: number) {
    const vOffset = vDoc.doc.offsetAt(vDoc.toVirtualPosition(offset));
    return (this.parse(vDoc) as Node).findChildAtOffset(vOffset, true) ?? undefined;
  }

  #toRange(vDoc: VirtualDocument, node: Node): Range {
    return vDoc.toRange({ start: vDoc.doc.positionAt(node.offset), end: vDoc.doc.positionAt(node.end) });
  }

  /** Selector for the element at the cursor position */
  elementSelectorAt(vDoc: VirtualDocument, offset: number) {
    const node = this.#nodeAt(vDoc, offset);
    const selector = node?.type === NodeType.ElementNameSelector ? node : node?.parent;
    if (selector?.type !== NodeType.ElementNameSelector) return;
    return { tag: selector.getText(), range: this.#toRange(vDoc, selector) };
  }

  /** Custom properties at the cursor, such as `--color` */
  customPropertyAt(vDoc: VirtualDocument, offset: number) {
    const node = this.#nodeAt(vDoc, offset);
    if (node?.type !== NodeType.Identifier || !node.getText().startsWith('--')) return;
    return { name: node.getText(), range: this.#toRange(vDoc, node) };
  }

  /** Declaration and usage of custom properties in documentation */
  customPropertyLocations(vDoc: VirtualDocument, name: string) {
    const declarations: Range[] = [];
    const references: Range[] = [];
    const visit = (node: Node) => {
      if (node.type === NodeType.Identifier && node.getText() === name) {
        const isDeclaration = node.findAParent(NodeType.CustomPropertyDeclaration)?.getChild(0) === node.parent;
        (isDeclaration ? declarations : references).push(this.#toRange(vDoc, node));
      }
      node.getChildren().forEach(visit);
    };
    visit(this.parse(vDoc) as Node);
    return { declarations, references };
  }

  foldingRanges(vDoc: VirtualDocument): FoldingRange[] {
    return this.#ls.getFoldingRanges(vDoc.doc).map((range) => translateFoldingRange(vDoc, range));
  }

  symbols(vDoc: VirtualDocument): DocumentSymbol[] {
    return this.#ls.findDocumentSymbols2(vDoc.doc, this.parse(vDoc)).map((s) => translateDocumentSymbol(vDoc, s));
  }

  colors(vDoc: VirtualDocument): ColorInformation[] {
    return this.#ls.findDocumentColors(vDoc.doc, this.parse(vDoc)).map(({ color, range }) => ({
      color,
      range: vDoc.toRange(range),
    }));
  }

  /** Color representation is independent of documentation. Use an empty document. */
  colorPresentations(color: Color, range: Range): ColorPresentation[] {
    const doc = TextDocument.create('', 'css', 0, '');
    return this.#ls.getColorPresentations(doc, this.#ls.parseStylesheet(doc), color, range);
  }
}
