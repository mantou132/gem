import type {
  CompletionItem,
  CompletionList,
  DocumentSymbol,
  FoldingRange,
  Hover,
  TextEdit,
} from '@mantou/vscode-html-languageservice';

import type { VirtualDocument } from './template';

/**
 * `completionItem/resolve` is also sent to TypeScript, using TypeScript's data format to prevent errors.
 * Name with prefix causes TypeScript to fail finding corresponding completion items and returns them verbatim
 */
export interface GemCompletionData {
  fileName: string;
  position: number;
  name: string;
  gem: true;
}

function translateTextEdit(vDoc: VirtualDocument, edit: TextEdit): TextEdit {
  return { newText: edit.newText, range: vDoc.toRange(edit.range) };
}

function translateCompletionItem(vDoc: VirtualDocument, offset: number, item: CompletionItem): CompletionItem {
  const { textEdit, additionalTextEdits } = item;
  const data: GemCompletionData = { fileName: vDoc.fileName, position: offset, name: `gem:${item.label}`, gem: true };
  return {
    ...item,
    data,
    textEdit:
      textEdit && 'range' in textEdit
        ? translateTextEdit(vDoc, textEdit)
        : textEdit && {
            newText: textEdit.newText,
            insert: vDoc.toRange(textEdit.insert),
            replace: vDoc.toRange(textEdit.replace),
          },
    additionalTextEdits: additionalTextEdits?.map((edit) => translateTextEdit(vDoc, edit)),
  };
}

export function translateCompletionList(vDoc: VirtualDocument, offset: number, list: CompletionList): CompletionList {
  return { ...list, items: list.items.map((item) => translateCompletionItem(vDoc, offset, item)) };
}

export function translateHover(vDoc: VirtualDocument, hover: Hover | null): Hover | null {
  return hover && { ...hover, range: hover.range && vDoc.toRange(hover.range) };
}

/** Only convert line numbers */
export function translateFoldingRange(vDoc: VirtualDocument, range: FoldingRange): FoldingRange {
  const { start, end } = vDoc.toRange({
    start: { line: range.startLine, character: 0 },
    end: { line: range.endLine, character: 0 },
  });
  return { ...range, startLine: start.line, endLine: end.line, startCharacter: undefined, endCharacter: undefined };
}

export function translateDocumentSymbol(vDoc: VirtualDocument, symbol: DocumentSymbol): DocumentSymbol {
  return {
    ...symbol,
    range: vDoc.toRange(symbol.range),
    selectionRange: vDoc.toRange(symbol.selectionRange),
    children: symbol.children?.map((child) => translateDocumentSymbol(vDoc, child)),
  };
}
