import { Effect } from 'effect';

import { FeedHttp } from './http';

/** feedPad's product token, as robots.txt names agents (RFC 9309). */
const AGENT = 'feedpad';
/** How much of a robots.txt is read: what RFC 9309 asks a crawler to read at least. */
const MAX_ROBOTS = 500 * 1024;

type Rule = { allow: boolean; pattern: string };

/**
 * Whether a path matches a robots.txt pattern: `*` is any run of characters and a final `$` ends the path; otherwise a
 * pattern matches as a prefix. Two pointers with one star to fall back to, never a regex, so no pattern is slow (FEED-230).
 */
function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$');
  const p = anchored ? pattern.slice(0, -1) : pattern;
  let i = 0;
  let j = 0;
  let star = -1;
  let mark = 0;
  while (i < path.length) {
    if (!anchored && j === p.length) return true;
    if (p[j] === '*') {
      star = j++;
      mark = i;
    } else if (j < p.length && p[j] === path[i]) {
      i++;
      j++;
    } else if (star >= 0) {
      j = star + 1;
      i = ++mark;
    } else {
      return false;
    }
  }
  while (p[j] === '*') j++;
  return j === p.length;
}

/**
 * Whether a robots.txt lets feedPad read this page (RFC 9309): feedPad's own groups when it has any, else those for
 * every agent; the longest matching rule wins, Allow on a tie; no matching rule allows.
 */
export function robotsAllows(robots: string, page: URL): boolean {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let group: (typeof groups)[number] | undefined;
  for (const raw of robots.slice(0, MAX_ROBOTS).split(/\r\n|\r|\n/)) {
    const line = raw.replace(/#.*/, '');
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === 'user-agent') {
      // Agent lines in a row share one group; one after its rules starts the next.
      if (!group || group.rules.length > 0) groups.push((group = { agents: [], rules: [] }));
      group.agents.push(value.toLowerCase().split(/[/\s]/)[0]);
    } else if ((key === 'allow' || key === 'disallow') && group && value) {
      // Paths compare percent-encoded, as the page's own path is.
      group.rules.push({ allow: key === 'allow', pattern: value.replace(/[^\x21-\x7e]+/g, encodeURIComponent) });
    }
  }
  const own = groups.filter(({ agents }) => agents.includes(AGENT));
  const rules = (own.length > 0 ? own : groups.filter(({ agents }) => agents.includes('*'))).flatMap(({ rules }) => rules);
  const path = page.pathname + page.search;
  let winner: Rule | undefined;
  for (const rule of rules) {
    if (!matches(rule.pattern, path)) continue;
    if (!winner || rule.pattern.length > winner.pattern.length || (rule.pattern.length === winner.pattern.length && rule.allow)) winner = rule;
  }
  return winner?.allow ?? true;
}

/**
 * Whether the page's site lets feedPad read it, from its robots.txt under the fetch policy (T18); one that's missing or
 * can't be read allows all (FEED-230).
 */
export const robotsAllow = Effect.fnUntraced(function* (pageUrl: string): Effect.fn.Return<boolean, never, FeedHttp> {
  const http = yield* FeedHttp;
  const page = new URL(pageUrl);
  const robots = yield* http.get(new URL('/robots.txt', page).href).pipe(Effect.catch(() => Effect.succeed(null)));
  return robots?._tag !== 'Fetched' || robotsAllows(robots.body, page);
});
