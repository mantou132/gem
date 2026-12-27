import { defaultTheme, toThemeProp } from './default-theme';

export type Theme = typeof defaultTheme;

/**
 * The theme value, CSS variables are defined in the HTML template's `:root` (CLI-generated), and users can override them.
 * Without using `createTheme`, the variable names have random suffixes, and the theme differs between server and client, causing style flicker upon hydration.
 */
export const theme = Object.fromEntries(
  Object.keys(defaultTheme).map((key) => [key, `var(${toThemeProp(key)})`]),
) as Theme;

/**
 * Color for text and buttons: typically derived from logo. Direct use on text results in insufficient contrast.
 * Tone blend: deepens on light backgrounds, lightens on dark backgrounds, reduces saturation during blending, then increases saturation.
 */
export const primaryTextColor = `oklch(from color-mix(in oklch, ${theme.primaryColor}, ${theme.textColor} 50%) l calc(c * 2) h)`;
