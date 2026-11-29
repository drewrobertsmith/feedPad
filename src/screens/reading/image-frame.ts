/** An image's size, when its page or its header gave one (FEE-166). */
export type ImageSize = { width: number; height: number };

/** The lead is never taller than this share of the visible height, so the text starts on the first screen (FEE-166). */
export const LEAD_CAP = 0.6;

/**
 * How a Reading view image is framed (FEE-166): at its own shape, across the column, but never taller than the
 * visible height (`LEAD_CAP` of it for the lead); a taller one is drawn whole, narrower, centred. Without a size, 16:9.
 * `maxWidth` holds the cap, so the frame needs no measuring of the column.
 */
export function imageFrame(size: ImageSize | undefined, visibleHeight: number, lead: boolean) {
  const aspectRatio = size && size.width > 0 && size.height > 0 ? size.width / size.height : 16 / 9;
  const cap = visibleHeight * (lead ? LEAD_CAP : 1);
  return { aspectRatio, maxWidth: cap * aspectRatio };
}
