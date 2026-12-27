import type { VSCodeEmmetConfig } from '@mantou/vscode-emmet-helper';

/** Consistent with ts-gem-plugin configuration; `ssr` is only supported by ts-gem-lsp. */
export interface GemConfiguration {
  /** Write standard custom elements. Suggest certain parts be flagged as warnings */
  strict: boolean;
  /** Warn about patterns that prevent hydration. */
  ssr: boolean;
  emmet: VSCodeEmmetConfig;
  /** The declaration file in dependencies does not have decorators. Infer tag name from class name. */
  elementDefineRules: Record<string, string>;
}

export const defaultConfiguration: GemConfiguration = {
  strict: false,
  ssr: false,
  emmet: {},
  elementDefineRules: {},
};
