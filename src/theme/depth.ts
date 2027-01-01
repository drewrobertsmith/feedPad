import type { ViewStyle } from 'react-native';

import { palette, themes, type ThemeName } from '@/theme/tokens';

/**
 * How physical a control looks (FEE-74, D27), in Android's terms (D29): a tonal face a step off the
 * page and a soft shadow below it, stepped together on named levels, as Material 3's elevated chips and
 * buttons are. No light down the face and no top-edge sheen: Material lights no surface from above.
 * Ordinary controls, chips and buttons, are flat and tonal (FEED-234, FEED-236). Two fills carry a meaning, and stay
 * under the finger: chosen, in Gold, and action, in Forest, the main thing to do, which floats. A chip lifted or opened
 * for editing is raised, a card to choose or a main button that isn't ready soft, and any other control under the
 * finger pressed (with Android's ripple, from `rippleColor`). Articles, rows and pages have none.
 * The only source of shadows in the app (Q19).
 */
export const DEPTH_LEVELS = ['soft', 'raised', 'pressed', 'tonal', 'chosen', 'action'] as const;
export type DepthLevel = (typeof DEPTH_LEVELS)[number];

type Layers = {
  /** The control's own colour; its label reads on it at 4.5:1 (Q14, D26). */
  face: string;
  /** A soft shadow below the control: offset `y` and `blur` in points, and how dark (0–1). */
  shadow: { y: number; blur: number; alpha: number };
};

/**
 * The shapes a face with depth takes (FEE-81): a pill or circle for what's pressed in passing (chips,
 * buttons), a card's `rounded-lg` corners for what holds a few lines (a site's feeds to choose from).
 */
export const SHAPE_RADIUS = { round: 9999, card: 8 } as const;
export type DepthShape = keyof typeof SHAPE_RADIUS;

/**
 * A chip's corners in points (FEED-234), so one can ease into another: squarer when chosen, tighter still under the
 * finger. Any other chip is a pill, whose corner is half its height.
 */
export const CHIP_CORNER = { chosen: 12, pressed: 8 } as const;

/** The shared button's corners in points (FEED-236): rounder when it's the main one, which tightens under the finger. */
export const BUTTON_CORNER = { plain: 20, primary: 28, primaryPressed: 12 } as const;

/** The floating button's corners in points (FEED-236): a rounded square as +, tighter under the finger. As ↑ it's a circle. */
export const FAB_CORNER = { add: 16, pressed: 12 } as const;

/** A group of a sheet's rows' corners in points (FEED-238): where the group ends, and between its rows. */
export const GROUP_CORNER = { outer: 20, inner: 4 } as const;

/** An Article's picture's corner in points (FEED-235): the same in the list, in the Reading view and on the way between. */
export const PICTURE_CORNER = 20;

/** What's drawn on Gold, in both themes (FEED-234): Midnight, and the deep brick for an icon that removes (D19). */
export const ON_CHOSEN = { text: palette.midnight, destructive: palette.brickDeep } as const;

const NO_SHADOW = { y: 0, blur: 0, alpha: 0 };
/** What a shadow is made of: black on Midnight, Midnight on cream. */
const SHADOW: Record<ThemeName, string> = { dark: palette.black, light: palette.midnight };
/** Material 3's pressed-state strength, for the ripple. */
const PRESSED_STATE = 0.1;

export const depth: Record<ThemeName, Record<DepthLevel, Layers>> = {
  dark: {
    soft: { face: palette.dusk, shadow: { y: 1, blur: 2, alpha: 0.45 } },
    raised: { face: palette.navy, shadow: { y: 3, blur: 8, alpha: 0.5 } },
    pressed: { face: palette.dusk, shadow: NO_SHADOW },
    tonal: { face: palette.duskRaised, shadow: NO_SHADOW },
    chosen: { face: palette.gold, shadow: NO_SHADOW },
    action: { face: palette.forestRaised, shadow: { y: 3, blur: 8, alpha: 0.5 } },
  },
  light: {
    soft: { face: palette.paper, shadow: { y: 1, blur: 2, alpha: 0.16 } },
    raised: { face: palette.paperRaised, shadow: { y: 3, blur: 10, alpha: 0.24 } },
    pressed: { face: palette.sand, shadow: NO_SHADOW },
    tonal: { face: palette.sand, shadow: NO_SHADOW },
    chosen: { face: palette.goldLight, shadow: NO_SHADOW },
    action: { face: palette.forest, shadow: { y: 3, blur: 10, alpha: 0.24 } },
  },
};

/**
 * How far below a control its deepest shadow reaches, at any level in either scheme (FEE-148): its offset plus its
 * blur. Anything that clips, such as a scroller, leaves this much room under its controls so no shadow is cut.
 */
export const SHADOW_REACH = Math.max(
  ...Object.values(depth).flatMap((levels) => Object.values(levels).map(({ shadow }) => shadow.y + shadow.blur)),
);

/** `#RRGGBB` at `alpha`, as React Native's styles take it. */
function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** The style that puts a control at `level` in `scheme`: its face and its shadow, together. */
export function depthStyle(scheme: ThemeName, level: DepthLevel): ViewStyle {
  const { face, shadow } = depth[scheme][level];
  return {
    backgroundColor: face,
    boxShadow: [
      {
        offsetX: 0,
        offsetY: shadow.y,
        blurRadius: shadow.blur,
        color: withAlpha(SHADOW[scheme], shadow.alpha),
      },
    ],
  };
}

/** Android's press ripple on a control at `level`: its label's colour at Material's pressed-state strength. */
export function rippleColor(scheme: ThemeName, level?: DepthLevel): string {
  const label = level === 'chosen' ? ON_CHOSEN.text : level === 'action' ? themes[scheme].onAction : themes[scheme].text;
  return withAlpha(label, PRESSED_STATE);
}
