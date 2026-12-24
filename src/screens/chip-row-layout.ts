import { motion } from '@/theme/motion';

/** A chip's label is at most this many characters, so one long name can't fill the row (FEE-44). */
export const CHIP_LABEL_CHARS = 16;

/**
 * A Feed's name as its chip shows it: as it is when short, else cut at the last word that fits
 * (or mid-word, when one word is too long) with an ellipsis. TalkBack still hears the full name.
 */
export function chipLabel(title: string, max = CHIP_LABEL_CHARS): string {
  if (title.length <= max) return title;
  const space = title.slice(0, max + 1).lastIndexOf(' ');
  const cut = space > max / 2 ? title.slice(0, space) : title.slice(0, max);
  return `${cut.trimEnd()}…`;
}

/**
 * Where the chip row's fades turn on, as scroll positions (FEE-44): the start fades in over the first `fade` of
 * scroll, the end fades out over the last. Null when every chip fits, or before the row has measured itself.
 */
export function fadeRanges(width: number, contentWidth: number, fade: number) {
  const max = contentWidth - width;
  if (width <= 0 || max <= 1) return null;
  return { start: [0, fade], end: [max - fade, max] };
}

/**
 * Where to scroll so the chosen chip sits wholly clear of the fades, just past the start one; null when it
 * already does (FEE-44). The start fade only shows once the row is scrolled.
 */
export function revealOffset(
  chip: { x: number; width: number },
  at: { scrollX: number; width: number; fade: number },
): number | null {
  const left = at.scrollX <= 1 ? 0 : at.scrollX + at.fade;
  const right = at.scrollX + at.width - at.fade;
  if (chip.x >= left && chip.x + chip.width <= right) return null;
  return Math.max(0, chip.x - at.fade);
}

export { transparent } from '@/theme/tokens';

/** The theme colour a chip's label takes, and its badge; the chosen one's label sits on Gold, so it's drawn in `ON_CHOSEN` (FEED-234). */
export type ChipTone = 'accent' | 'text' | 'textMuted';

/**
 * Chosen is Gold (D5) and beats lit; a Feed with a Return shows at full strength (FEE-157); every other chip is
 * muted, so the row never competes with the Articles.
 */
export function chipTone({ selected, lit = false }: { selected: boolean; lit?: boolean }): ChipTone {
  return selected ? 'accent' : lit ? 'text' : 'textMuted';
}

/** How a chip changes state (FEE-117): its face and label ease over a short, standard curve, or at once (Q17). */
export function chipSettle(reduceMotion: boolean): { duration: number; easing: readonly [number, number, number, number] } {
  const { duration, easing } = motion.chipSelect;
  return { duration: reduceMotion ? 0 : duration, easing };
}

/** How long a Feed must fail every try before its chip says it's not updating (FEE-126): a passing blip says nothing. */
export const NOT_UPDATING_AFTER = 24 * 3_600_000;

/** Whether a Feed's chip says it's not updating (FEE-126): it has failed every try for a day, by the app's own clock. */
export function notUpdating(chip: { failing?: { since: number } }, now: number): boolean {
  return chip.failing !== undefined && now - chip.failing.since >= NOT_UPDATING_AFTER;
}
