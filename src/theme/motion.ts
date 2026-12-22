/**
 * Motion tokens (D7): motion appears on action, never while reading. A spring is
 * `{ damping, stiffness }` for React Native's Animated; "Remove animations" skips it (Q17).
 */
export const motion = {
  /**
   * Choosing a chip (FEE-117): its face and label ease to the chosen look, and the one no longer chosen eases
   * back, as a Material 3 chip changes state: short, on Material's standard curve, with nothing scaling or
   * bouncing, since it's one of the app's most frequent actions.
   */
  chipSelect: { duration: 150, easing: [0.2, 0, 0, 1] },
  /**
   * A row's picture arriving over its thumbhash's blur (FEE-167): the same picture coming into focus, so a short
   * dissolve, easing out. Rows are scanned every day, so it's brief; a picture already loaded shows at once, and with
   * Remove animations the picture replaces the blur at once too.
   */
  thumbnailArrive: { duration: 150, timing: 'ease-out', effect: 'cross-dissolve' },
  /**
   * The chip row reorders (FEE-157): a Return arriving or ending. Every chip glides to its new place together over
   * `duration` on Material's emphasized curve, the chip that travels furthest riding on top, raised, so you can follow
   * it and two chips never share a place unseen. A Return arriving holds that lift `settle` longer once it lands, then
   * sets down: the row's one beat of emphasis, since it marks the rare thing the chip row exists for.
   */
  chipMove: { duration: 300, easing: [0.2, 0, 0, 1], settle: 600 },
  /**
   * Choosing another chip (FEE-116) moves the list on Material's shared axis X: the old chip's rows slide
   * `distance` away from the new chip's side and fade out over `out`, accelerating away, and only then do the
   * new chip's rows slide in from that side and fade up over `in`, settling. The header stays still.
   */
  chipSwitch: { distance: 30, out: 90, in: 210, outEasing: [0.3, 0, 0.8, 0.15], inEasing: [0.05, 0.7, 0.1, 1] },
  /**
   * Opening an Article (FEE-114): the tapped row grows into the page, Material's container transform, in
   * `duration` on Material's emphasized curve, and shrinks back into it in `close`. The row's content fades
   * out by `fadeThrough` of the way, and only then does the page's fade in, rising `rise` points; the list
   * dims under a scrim of black at `scrim`. Opening stays inside the 300 ms tap-to-text budget.
   */
  articleOpen: { duration: 300, close: 250, easing: [0.2, 0, 0, 1], fadeThrough: 0.35, rise: 8, scrim: 0.32 },
  /**
   * With no row to grow from (an Article opened from a link) or to go back into (scrolled away, or gone),
   * the page comes and goes on Material's shared axis Z: a fade, from or to slightly smaller (FEE-114).
   */
  articleAxis: { scale: 0.92, duration: 250, close: 200 },
  /**
   * Android's predictive back on a page (FEE-114), as Material draws it: at the end of the gesture the
   * page is `scale` of its size, rounded by `radius`, and leans `width / 20 - inset` away from the edge.
   * Cancelling springs it back with no overshoot.
   */
  predictiveBack: { scale: 0.9, inset: 8, radius: 28, cancel: { duration: 250, dampingRatio: 1 } },
  /**
   * The floating button's + turning into ↑ and back (FEED-178): one drawing, its arms' pivot rising to the tip as each
   * arm turns 45° down. Quick and small, since you see it every time you scroll far down, on Material's emphasized curve.
   */
  fabMorph: { duration: 250, easing: [0.2, 0, 0, 1] },
  /**
   * ↑ extending to "↑ New Articles" and collapsing back (FEED-178), as Material's extended floating button does: the
   * face grows over `duration` while the ↑ keeps its shape, and the label fades in over the second half, sliding
   * `slide` points into place; collapsing, it fades out over the first half. Replaces D46's pill.
   */
  fabExtend: { duration: 300, easing: [0.2, 0, 0, 1], slide: 8 },
  /**
   * A long-pressed chip opening for Remove and Rename (D79), and closing: it grows at both ends over `duration` on
   * Material's emphasized curve, its neighbours moving with it, and each button fades in once there's room (`fadeIn`),
   * or out before anything slides over it (`fadeOut`).
   */
  chipEdit: { duration: 300, easing: [0.2, 0, 0, 1], fadeIn: { delay: 100, duration: 150 }, fadeOut: 50 },
  /**
   * Back to top (FEED-178): a fast scroll you can watch rather than a jump, from where you are or, from further down,
   * from `screens` window heights up, over `duration` on Material's emphasized-decelerate curve, like a fling landing.
   */
  backToTop: { duration: 400, screens: 3, easing: [0.05, 0.7, 0.1, 1] },
  /**
   * The floating Add a Feed button sinking under its sheet (FEED-176): as the sheet rises from it, it drops `drop`
   * points, shrinks to `scale` and fades, in `down`; when the sheet closes it comes back, a little slower, in `back`.
   * Both on Material's emphasized curve, so the sheet reads as coming from the button you tapped.
   */
  fabSink: { drop: 8, scale: 0.8, down: 150, back: 250, easing: [0.2, 0, 0, 1] },
  /**
   * The strip behind the status bar tinting, a fade from the surface tone to the page, once content scrolls under it, and losing it at the top
   * (FEED-193), as Material's top app bar does: a short colour change on Material's standard curve, nothing moving.
   */
  statusBarTint: { duration: 150, easing: [0.2, 0, 0, 1] },
  /**
   * A New Article arriving at the top of Feeds (FEE-104, FEED-219): the rows below ease down on Material's
   * emphasized curve, then, once the space is open, the new row fades in where it lives, so nothing ever
   * shares a place.
   */
  rowsArrive: { duration: 300, easing: [0.2, 0, 0, 1], fadeIn: 150 },
  /**
   * A batch at the top streams in one Article at a time (FEED-219, owner's look): `apart`, or closer for a
   * big batch so it's all in `within`, the push-downs then rippling into each other.
   */
  rowsStream: { apart: 500, within: 3000 },
  /**
   * The "Updated" line, in the same moment (FEE-104): only the part whose words change moves, the old words
   * fading out fully before the new ones fade in, so two never share a place.
   */
  lineChange: { out: 100, in: 150 },
  /**
   * The dot beside "Updating…" while New Articles stream in (FEED-221, owner's look): it comes and goes with the
   * line's words, then breathes, fading to `dim` and back every `pulse`, gently enough to sit under reading.
   */
  liveDot: { pulse: 700, dim: 0.35 },
} as const;
