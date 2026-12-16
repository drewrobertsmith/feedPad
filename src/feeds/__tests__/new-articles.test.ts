import { leaveTop, reachTop, release, update, type NewArticles } from '@/feeds/new-articles';
import { motion } from '@/theme/motion';

/** A list on screen in All, scrolled down, nothing waiting. */
const shown = (ids: string[], view = 'all'): NewArticles => update(update(null, view, [], false), view, ids, false);

describe('what counts as new Articles (FEE-102)', () => {
  test('an Article not shown before, while scrolled down, is waiting at the top', () => {
    expect(update(shown(['a1', 'a2']), 'all', ['n1', 'a1', 'a2'], false).waiting).toBe(true);
  });

  test('at the top, nothing waits: the new rows are in view', () => {
    expect(update(shown(['a1', 'a2']), 'all', ['n1', 'a1', 'a2'], true).waiting).toBe(false);
  });

  test('a first load, with nothing on screen yet, counts nothing', () => {
    expect(update(null, 'all', ['a1', 'a2'], false).waiting).toBe(false);
    expect(update(update(null, 'all', [], false), 'all', ['a1', 'a2'], false).waiting).toBe(false);
  });

  test("replacing a list already on screen (a resume's update) counts its new Articles", () => {
    expect(update(shown(['old1', 'old2']), 'all', ['new1', 'old1', 'old2'], false).waiting).toBe(true);
  });

  test("switching chips counts nothing: another chip's Articles are a new list", () => {
    expect(update(shown(['a1', 'a2'], 'all'), 'f2', ['c1', 'c2'], false).waiting).toBe(false);
  });

  test('a chip switch forgets what was waiting', () => {
    const waiting = update(shown(['a1']), 'all', ['n1', 'a1'], false);
    expect(update(waiting, 'f1', ['a1'], false).waiting).toBe(false);
  });

  test('rows that only changed (Read, a new title) count nothing', () => {
    expect(update(shown(['a1', 'a2']), 'all', ['a1', 'a2'], false).waiting).toBe(false);
  });

  test('fewer Articles (one cleaned up or removed) count nothing', () => {
    expect(update(shown(['a1', 'a2']), 'all', ['a1'], false).waiting).toBe(false);
  });

  test('more arrivals while scrolled keep the one note waiting', () => {
    const once = update(shown(['a1']), 'all', ['n1', 'a1'], false);
    const twice = update(once, 'all', ['n2', 'n1', 'a1'], false);
    expect(twice.waiting).toBe(true);
    // And an update with nothing new doesn't clear it.
    expect(update(twice, 'all', ['n2', 'n1', 'a1'], false).waiting).toBe(true);
  });

  test('reaching the top clears it, and what arrived is no longer new', () => {
    const waiting = update(shown(['a1']), 'all', ['n1', 'a1'], false);
    const top = reachTop(waiting);
    expect(top.waiting).toBe(false);
    expect(update(top, 'all', ['n1', 'a1'], false).waiting).toBe(false);
  });

  test('the state holds no number to show: only whether something is waiting (P7)', () => {
    const waiting = update(shown(['a1']), 'all', ['n1', 'n2', 'a1'], false);
    // The stream's pace is the one number, and it's never shown.
    const { pace: _pace, ...rest } = waiting;
    expect(Object.values(rest).filter((value) => typeof value === 'number')).toEqual([]);
  });
});

describe('which Articles arrive in view, at the top (FEE-104)', () => {
  test('at the top, the new Articles are the ones arriving, newest first as listed', () => {
    expect(update(shown(['a1', 'a2']), 'all', ['n1', 'n2', 'a1', 'a2'], true).arrived).toEqual(['n1', 'n2']);
  });

  test('scrolled down, nothing arrives in view: they wait above, and the button says so', () => {
    expect(update(shown(['a1']), 'all', ['n1', 'a1'], false).arrived).toEqual([]);
  });

  test('a first load, a chip switch and a change to existing rows bring nothing in', () => {
    expect(update(null, 'all', ['a1'], true).arrived).toEqual([]);
    expect(update(update(null, 'all', [], true), 'all', ['a1'], true).arrived).toEqual([]);
    expect(update(shown(['a1']), 'f2', ['c1'], true).arrived).toEqual([]);
    expect(update(shown(['a1']), 'all', ['a1'], true).arrived).toEqual([]);
  });

  test('the next update forgets what last arrived', () => {
    const arrived = update(shown(['a1']), 'all', ['n1', 'a1'], true);
    expect(update(arrived, 'all', ['n1', 'a1'], true).arrived).toEqual([]);
  });
});

describe('at the top, a batch streams in one Article at a time (FEED-219)', () => {
  const { apart, within } = motion.rowsStream;
  /** A batch arriving at the top, streamed. */
  const stream = (state: NewArticles, ids: string[]) => update(state, 'all', ids, true, true);
  /** Releases every held Article, collecting what arrives in order. */
  const drain = (state: NewArticles) => {
    const order: string[] = [];
    while (state.held.length > 0) {
      state = release(state);
      order.push(...state.arrived);
    }
    return { state, order };
  };

  test('the oldest arrives at once and the rest wait their turn, oldest first, so the newest lands last', () => {
    const first = stream(shown(['a1']), ['n1', 'n2', 'n3', 'a1']);
    expect(first.arrived).toEqual(['n3']);
    expect(first.held).toEqual(['n2', 'n1']);
    expect(drain(first).order).toEqual(['n2', 'n1']);
    expect(first.waiting).toBe(false);
  });

  test('one new Article arrives at once, as before: nothing is held', () => {
    const one = stream(shown(['a1']), ['n1', 'a1']);
    expect(one.arrived).toEqual(['n1']);
    expect(one.held).toEqual([]);
  });

  test('a small batch keeps a relaxed gap; a big one tightens to finish within a few seconds', () => {
    expect(stream(shown(['a1']), ['n1', 'n2', 'a1']).pace).toBe(apart);
    const many = Array.from({ length: 25 }, (_, i) => `n${i}`);
    const big = stream(shown(['a1']), [...many, 'a1']);
    expect(big.pace).toBeLessThan(apart);
    expect(big.pace * big.held.length).toBeLessThanOrEqual(within);
  });

  test('a batch arriving mid-stream joins the end, so the newest of everything lands last, nothing twice', () => {
    const first = stream(shown(['a1']), ['n2', 'n1', 'a1']);
    const joined = stream(first, ['m2', 'm1', 'n2', 'n1', 'a1']);
    expect(joined.arrived).toEqual([]);
    expect(drain(joined).order).toEqual(['n2', 'm1', 'm2']);
  });

  test('an update with nothing new leaves the stream running', () => {
    const first = stream(shown(['a1']), ['n2', 'n1', 'a1']);
    expect(stream(first, ['n2', 'n1', 'a1']).held).toEqual(['n2']);
  });

  test('a held Article that leaves the list (cleaned up, its Feed removed) is dropped from the stream', () => {
    const first = stream(shown(['a1']), ['n3', 'n2', 'n1', 'a1']);
    expect(stream(first, ['n3', 'n1', 'a1']).held).toEqual(['n3']);
  });

  test('leaving the top mid-stream lets every held Article in at once, waiting above you', () => {
    const left = leaveTop(stream(shown(['a1']), ['n3', 'n2', 'n1', 'a1']));
    expect(left.held).toEqual([]);
    expect(left.waiting).toBe(true);
    expect(left.arrived).toEqual([]);
  });

  test('leaving the top with no stream changes nothing', () => {
    const still = shown(['a1']);
    expect(leaveTop(still)).toBe(still);
  });

  test('a new view (a chip switch) ends the stream: its list shows at once', () => {
    const streaming = stream(shown(['a1']), ['n2', 'n1', 'a1']);
    expect(update(streaming, 'f1', ['c1'], true, true).held).toEqual([]);
  });

  test('without streaming (Remove animations), a batch arrives at once, as before', () => {
    const once = update(shown(['a1']), 'all', ['n1', 'n2', 'a1'], true, false);
    expect(once.arrived).toEqual(['n1', 'n2']);
    expect(once.held).toEqual([]);
  });

  test('scrolled down, nothing streams: the batch waits above you', () => {
    const scrolled = update(shown(['a1']), 'all', ['n1', 'n2', 'a1'], false, true);
    expect(scrolled.held).toEqual([]);
    expect(scrolled.waiting).toBe(true);
  });

  test('releasing with nothing held changes nothing', () => {
    const still = shown(['a1']);
    expect(release(still)).toBe(still);
  });
});
