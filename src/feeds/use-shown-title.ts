import { useState } from 'react';

import type { FeedChip } from '@/feeds/feeds-data';

const ALL_TITLE = 'Feeds';

/**
 * The title over the rows on screen (FEED-237, D83): the name of the Feed they belong to (`chip`), or Feeds on All. A
 * Feed just removed keeps its name until its rows go, so the title never names a list that isn't showing.
 */
export function useShownTitle(chip: string | null, chips: Pick<FeedChip, 'id' | 'title'>[]): string {
  const onAll = chip === null || chips.length === 0;
  const name = onAll ? ALL_TITLE : chips.find(({ id }) => id === chip)?.title;
  const [last, setLast] = useState(name ?? ALL_TITLE);
  // Derived during render, as React recommends for adjusting state to new props.
  if (name !== undefined && name !== last) setLast(name);
  return name ?? last;
}
