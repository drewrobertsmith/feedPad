import type { ArticleRow } from '@/feeds/feeds-data';

/** A Read row's image fades back with its text (P7); text dims by colour, so contrast holds (Q14). */
export const READ_IMAGE_OPACITY = 0.55;

/** Whether a row is drawn small, as a Brief (D80): only in All, where rows name their Feeds. */
export const isBriefRow = (article: ArticleRow, feedNamed: boolean) => feedNamed && article.brief === true;

/** A row's own layout, shared by the row and the copy the Reading view grows from (FEE-114). */
export const rowClass = (brief: boolean) => `flex-row gap-group bg-background px-edge ${brief ? 'py-related' : 'py-group'}`;

/**
 * The space a row adds above itself in All (D80): with the rows' own padding, Briefs sit 16 apart and everything else
 * 32. It depends only on the row above, since the list draws a row again when its place changes, not when the next
 * row does.
 */
export const spaceAbove = (brief: boolean, aboveIsBrief: boolean) => (brief === aboveIsBrief ? undefined : 'pt-related');
