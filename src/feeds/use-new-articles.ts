import { useEffect, useMemo, useState } from 'react';

import { useEnvironment } from '@/environment';
import type { ArticleRow } from '@/feeds/feeds-data';
import { leaveTop, reachTop, release, update, type NewArticles } from '@/feeds/new-articles';

type Tracked = { state: NewArticles; articles: ArticleRow[]; atTop: boolean };

/**
 * Whether new Articles are waiting above you (FEE-102), for the list the screen shows in `view`
 * (All, or one Feed's id) and whether you're at the top. At the top a batch streams in one Article at a
 * time (FEED-219), so `articles` is what the list shows now, and `streaming` holds the "Updated" line back
 * until the last is in. Remove animations shows a batch at once (Q17). `clear` is for going to the top by
 * the floating button (FEED-178).
 */
export function useNewArticles(view: string, rows: ArticleRow[], atTop: boolean) {
  const { reduceMotion } = useEnvironment();
  const [tracked, setTracked] = useState<Tracked>(() => ({
    state: update(null, view, rows.map((row) => row.id), atTop),
    articles: rows,
    atTop,
  }));
  // Derived during render, as React recommends for adjusting state to new props (as `useShownRows` does), and used
  // in this same render, so the list never shows a batch before it's held.
  let { state } = tracked;
  if (rows !== tracked.articles || view !== state.view) {
    state = update(state, view, rows.map((row) => row.id), atTop, !reduceMotion);
    setTracked({ state, articles: rows, atTop });
  } else if (atTop !== tracked.atTop) {
    state = atTop ? reachTop(state) : leaveTop(state);
    setTracked({ state, articles: rows, atTop });
  }
  const { held, pace } = state;
  useEffect(() => {
    if (held.length === 0) return;
    const next = setTimeout(() => setTracked((current) => ({ ...current, state: release(current.state) })), pace);
    return () => clearTimeout(next);
  }, [held, pace]);
  const articles = useMemo(() => {
    if (held.length === 0) return rows;
    const off = new Set(held);
    return rows.filter((row) => !off.has(row.id));
  }, [rows, held]);
  const clear = () => setTracked((current) => ({ ...current, state: reachTop(current.state) }));
  return { articles, waiting: state.waiting, arrived: state.arrived, streaming: held.length > 0, clear };
}
