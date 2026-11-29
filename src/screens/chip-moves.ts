import { useEffect, useState } from 'react';

import type { FeedChip } from '@/feeds/feeds-data';
import { motion } from '@/theme/motion';

/** One reorder's lifted chips: `moving` for the move, `arrived` (Returns arriving) a beat longer. `move` counts reorders. */
type Lift = { move: number; moving: ReadonlySet<string>; arrived: ReadonlySet<string> };

/**
 * The chips that ride on top as the order changes from `before` to `after`: of the chips in both, the ones that
 * travel furthest, and in a tie (neighbours swapping), the ones moving toward the front. A Feed added or removed
 * moves nobody on its own.
 */
function travellers(before: readonly string[], after: readonly string[]): Set<string> {
  const both = new Set(before.filter((id) => after.includes(id)));
  const was = before.filter((id) => both.has(id));
  const now = after.filter((id) => both.has(id));
  const moves = now.map((id, i) => ({ id, by: was.indexOf(id) - i })).filter(({ by }) => by !== 0);
  const furthest = Math.max(0, ...moves.map(({ by }) => Math.abs(by)));
  const far = moves.filter(({ by }) => Math.abs(by) === furthest);
  const forward = far.filter(({ by }) => by > 0);
  return new Set((forward.length > 0 ? forward : far).map(({ id }) => id));
}

/**
 * Which chips are lifted while the row reorders (FEE-157): the one that travels furthest rides on top, raised, for
 * the move (`motion.chipMove.duration`), so you can follow it; a Return arriving stays up `settle` longer once it
 * lands, then sets down. Nothing lifts when the row first shows, and nothing ever does with Remove animations on (Q17).
 * Its timers are cleared when they're replaced or it goes (Q20).
 */
export function useChipMoves(chips: FeedChip[], reduceMotion: boolean): ReadonlySet<string> {
  const ids = chips.map((chip) => chip.id);
  const [shown, setShown] = useState(ids);
  const [lift, setLift] = useState<Lift>({ move: 0, moving: new Set(), arrived: new Set() });
  // Derived during render, as React recommends for adjusting state to new props.
  if (shown.length !== ids.length || shown.some((id, i) => id !== ids[i])) {
    setShown(ids);
    const moving = reduceMotion ? new Set<string>() : travellers(shown, ids);
    if (moving.size > 0) {
      const arrived = new Set(chips.filter((chip) => moving.has(chip.id) && chip.returned).map((chip) => chip.id));
      setLift((now) => ({ move: now.move + 1, moving, arrived }));
    }
  }

  // Timed from each reorder, not from the lift's own changes: landing clears `moving`, and `settle` later, `arrived`.
  const { move } = lift;
  useEffect(() => {
    if (move === 0) return;
    const { duration, settle } = motion.chipMove;
    const landed = setTimeout(() => setLift((now) => ({ ...now, moving: new Set() })), duration);
    const setDown = setTimeout(() => setLift((now) => ({ ...now, arrived: new Set() })), duration + settle);
    return () => {
      clearTimeout(landed);
      clearTimeout(setDown);
    };
  }, [move]);

  return new Set([...lift.moving, ...lift.arrived]);
}
