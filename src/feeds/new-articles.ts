import { motion } from '@/theme/motion';

/**
 * Whether new Articles are waiting above where you're reading (FEE-102). A fetch reaches the list
 * live; scrolled down, its new rows go in above you and wait there, and the floating button says so (FEED-178). No React,
 * no timers: the screen feeds it each list it shows and whether you're at the top.
 *
 * It holds no count, only whether something is waiting (P7).
 */
export type NewArticles = {
  /** The chip view these Articles belong to: All, or one Feed's id. */
  readonly view: string;
  /** The Articles last on screen, by id. */
  readonly shown: ReadonlySet<string>;
  readonly waiting: boolean;
  /** The Articles that just arrived in view, at the top, as listed (FEE-104): they fade in as the rows below make room. */
  readonly arrived: readonly string[];
  /** At the top, the Articles still to stream in, oldest first, kept off the list until released (FEED-219). */
  readonly held: readonly string[];
  /** How long until the next held Article is released. */
  readonly pace: number;
};

const NOTHING_HELD = { held: [], pace: Infinity } as const;

/** The gap between a stream's Articles: relaxed for a few, tighter for many, so a batch is in within a few seconds. */
const paceFor = (queued: number) => Math.min(motion.rowsStream.apart, motion.rowsStream.within / queued);

/**
 * The state after the list is given `ids` in `view`. A new view, or a list filling an empty screen,
 * is a new list: nothing in it is new. Otherwise an id not given before is new, and waits unless
 * you're at the top, where it's in view. Once waiting, it waits until you reach the top.
 *
 * At the top, when `streams` (Remove animations is off), new Articles are held and released one at a time,
 * oldest first, so the newest lands last (FEED-219): the oldest at once, unless a stream is already running,
 * which a new batch joins at the end.
 */
export function update(state: NewArticles | null, view: string, ids: readonly string[], atTop: boolean, streams = false): NewArticles {
  const shown = new Set(ids);
  if (state === null || state.view !== view || state.shown.size === 0) return { view, shown, waiting: false, arrived: [], ...NOTHING_HELD };
  const fresh = ids.filter((id) => !state.shown.has(id));
  const queued = [...state.held.filter((id) => shown.has(id)), ...fresh.toReversed()];
  if (atTop && streams && queued.length > 0) {
    const running = state.held.length > 0;
    return {
      view,
      shown,
      waiting: false,
      arrived: running ? [] : queued.slice(0, 1),
      held: running ? queued : queued.slice(1),
      pace: paceFor(queued.length),
    };
  }
  const landing = new Set(queued);
  return {
    view,
    shown,
    waiting: !atTop && (state.waiting || queued.length > 0),
    arrived: atTop ? ids.filter((id) => landing.has(id)) : [],
    ...NOTHING_HELD,
  };
}

/** The next held Article streams in. */
export function release(state: NewArticles): NewArticles {
  const [next, ...rest] = state.held;
  return next === undefined ? state : { ...state, arrived: [next], held: rest };
}

/** You've left the top mid-stream: the rest go in at once, above you, and wait there. */
export function leaveTop(state: NewArticles): NewArticles {
  return state.held.length === 0 ? state : { ...state, waiting: true, arrived: [], ...NOTHING_HELD };
}

/** You've reached the top, by the floating button or by scrolling: whatever was waiting is in view. */
export function reachTop(state: NewArticles): NewArticles {
  return state.waiting ? { ...state, waiting: false } : state;
}
