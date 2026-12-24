/**
 * feedPad's colour tokens (D2–D5). The single source for every colour in the app:
 * `src/global.css` mirrors the themes' roles as Uniwind themes, and a test keeps the two in step.
 * Palette colours used only through the theme's own modules (the depth faces, D27) aren't mirrored.
 */
export const palette = {
  midnight: '#1D2532',
  /** A step darker than Midnight: the surface code sits on (FEE-149). */
  midnightDeep: '#161C27',
  /** Between Midnight and Navy: the face of a soft control on Midnight (FEE-74). */
  dusk: '#272F40',
  /** A flat control's face on Midnight (FEED-234). */
  duskRaised: '#2A3345',
  navy: '#333D5F',
  forest: '#2D423E',
  /** Forest lifted for Midnight: the main thing to do, in dark mode (FEED-236). */
  forestRaised: '#456660',
  sage: '#50716C',
  gold: '#CBB07B',
  /** Gold fails contrast on cream (1.8:1), so light mode uses this deeper gold. */
  goldDeep: '#6F5626',
  /** Gold as a fill on cream: the chosen chip in light mode (FEED-234). */
  goldLight: '#E2C98D',
  cream: '#F3ECDD',
  creamMuted: '#B9B2A4',
  sand: '#E8DECA',
  /** A step lighter than cream: the face of a soft control on cream (FEE-74). */
  paper: '#F9F5EC',
  /** Lighter still: the face of a raised control on cream. */
  paperRaised: '#FDFBF6',
  /** A step lighter than Navy: a menu over a sheet, which sits higher than the sheet (FEED-210). */
  navyRaised: '#3D4870',
  /** What a shadow is made of on Midnight. */
  black: '#000000',
  slate: '#4A5468',
  /** Destroys data (D19): readable on Navy and Midnight. */
  brickLight: '#E8A08A',
  /** Destroys data (D19), in light mode: readable on cream and sand. */
  brickDeep: '#8E2F23',
  /**
   * Code's colours (FEE-149): feedPad's hues, lifted for Midnight and deepened for cream, so syntax reads calmly in
   * the app's own palette. Each marks only the role a token's source gave it (Q30).
   */
  codeVioletLight: '#C3B8F0',
  codeVioletDeep: '#5B3F8F',
  codeSageLight: '#A9CC9E',
  codeSageDeep: '#3B6534',
  codeNavyLight: '#9CC4E4',
  codeNavyDeep: '#24567F',
} as const;

/**
 * What each colour means (Q30). `accent` is Gold: active or yours (D5). `destructive` is brick:
 * an action that destroys data, such as deleting an Account (D19). The rest are neutrals.
 */
export const TEXT_ROLES = ['text', 'textMuted', 'accent', 'destructive'] as const;
export const SURFACE_ROLES = ['background', 'surface', 'indicator'] as const;

type TextRole = (typeof TEXT_ROLES)[number];
type SurfaceRole = (typeof SURFACE_ROLES)[number];
/** Never used for text: hairlines and decoration only. */
type DecorRole = 'decor';
/** What's drawn on Forest, the main thing to do (FEED-236): cream in both themes, and on nothing else. */
type ActionRole = 'onAction';

export type Theme = Record<TextRole | SurfaceRole | DecorRole | ActionRole, string>;
export type ThemeName = 'dark' | 'light';

export const themes: Record<ThemeName, Theme> = {
  dark: {
    background: palette.midnight,
    surface: palette.navy,
    indicator: palette.navy,
    text: palette.cream,
    textMuted: palette.creamMuted,
    accent: palette.gold,
    destructive: palette.brickLight,
    decor: palette.sage,
    onAction: palette.cream,
  },
  light: {
    background: palette.cream,
    surface: palette.sand,
    indicator: palette.sand,
    text: palette.midnight,
    textMuted: palette.slate,
    accent: palette.goldDeep,
    destructive: palette.brickDeep,
    decor: palette.sage,
    onAction: palette.cream,
  },
};

/**
 * What colour means inside a code block, and only there (FEE-149, Q30): the role the source's highlighter gave a
 * token. Keywords violet, strings sage, function and component names navy, comments muted and italic; everything else
 * is the text colour. None borrows Gold (D5) or brick (D19). Code sits on a surface set into the page.
 */
export const CODE_ROLES = ['keyword', 'string', 'comment', 'function'] as const;
export type CodeTheme = Record<'surface' | 'text' | (typeof CODE_ROLES)[number], string>;

export const codeThemes: Record<ThemeName, CodeTheme> = {
  dark: {
    surface: palette.midnightDeep,
    text: palette.cream,
    keyword: palette.codeVioletLight,
    string: palette.codeSageLight,
    comment: palette.creamMuted,
    function: palette.codeNavyLight,
  },
  light: {
    surface: palette.sand,
    text: palette.midnight,
    keyword: palette.codeVioletDeep,
    string: palette.codeSageDeep,
    comment: palette.slate,
    function: palette.codeNavyDeep,
  },
};

/** A theme colour, fully transparent: a fade's far end. Theme colours are `#RRGGBB`. */
export function transparent(colour: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(colour)) throw new Error(`A fade needs a #RRGGBB colour, not ${colour}`);
  return `${colour}00`;
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio between two `#RRGGBB` colours. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * A menu's colours (FEED-210): a tone a step lighter than what it sits over, since it sits higher (owner's rule). Over
 * the page, the theme's surface, where brick stays readable for Remove; over a sheet, Navy Raised or paper.
 */
export function menuFace(scheme: ThemeName, over: 'page' | 'sheet'): { background: string; text: string; destructive: string } {
  const theme = themes[scheme];
  const background = over === 'page' ? theme.surface : scheme === 'dark' ? palette.navyRaised : palette.paper;
  return { background, text: theme.text, destructive: theme.destructive };
}
