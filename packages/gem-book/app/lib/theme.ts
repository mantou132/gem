import { defaultTheme, toThemeProp } from './default-theme';

export type Theme = typeof defaultTheme;

/**
 * The theme value, CSS variables are defined in the HTML template's `:root` (CLI-generated), and users can override them.
 * Does not use `createTheme`, whose variable names have random suffixes that differ between server and client and cause style flicker upon hydration.
 */
export const theme = Object.fromEntries(
  Object.keys(defaultTheme).map((key) => [key, `var(${toThemeProp(key)})`]),
) as Theme;

/**
 * Color for text and buttons: typically derived from logo. Direct use on text results in insufficient contrast.
 * Tone blend: deepens on light backgrounds, lightens on dark backgrounds, reduces saturation during blending, then increases saturation.
 */
export const primaryTextColor = `oklch(from color-mix(in oklch, ${theme.primaryColor}, ${theme.textColor} 50%) l calc(c * 2) h)`;
