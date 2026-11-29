import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import type { ChipsView, FeedChip } from '@/feeds/feeds-data';

/**
 * The server's chips in the order last applied (`held`, by id): each held chip keeps its place with its latest
 * data, a Feed that's gone leaves, and a new Feed joins at the end, so no chip on screen moves (FEE-154, Q1).
 * With nothing held yet, the server's order as it is.
 */
export function arrangeChips(held: readonly string[] | null, chips: FeedChip[]): FeedChip[] {
  if (held === null) return chips;
  const byId = new Map(chips.map((chip) => [chip.id, chip]));
  const known = new Set(held);
  return [...held.flatMap((id) => byId.get(id) ?? []), ...chips.filter((chip) => !known.has(chip.id))];
}

const sameOrder = (held: readonly string[] | null, chips: FeedChip[]) =>
  held !== null && held.length === chips.length && chips.every((chip, i) => chip.id === held[i]);

/**
 * The chips as the Feeds screen shows them. While All is chosen (`chosen` null, or anything that isn't one of the
 * User's Feeds, which means All), they follow the server's order as it changes (FEE-157). On a Feed, the order is
 * taken only when the owner arrives, on the first chips after a cold open or when the app comes back from the
 * background; between arrivals chips join and leave but never move (FEE-154, Q1). Its AppState listener is removed on
 * unmount (Q20).
 */
export function useHeldChips(view: ChipsView, chosen: string | null | undefined): ChipsView {
  const [held, setHeld] = useState<readonly string[] | null>(null);
  const [arriving, setArriving] = useState(true);
  useEffect(() => {
    let away = false;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') away = true;
      else if (state === 'active' && away) {
        away = false;
        setArriving(true);
      }
    });
    return () => subscription.remove();
  }, []);

  if (view.status !== 'ready') return view;
  const onAll = !view.chips.some((chip) => chip.id === chosen);
  const chips = arriving || onAll ? view.chips : arrangeChips(held, view.chips);
  // Derived during render, as React recommends for adjusting state to new props: the order shown is the one held.
  if (arriving) setArriving(false);
  if (!sameOrder(held, chips)) setHeld(chips.map((chip) => chip.id));
  return { status: 'ready', chips };
}
