import { isTag, type ChildNode, type Element } from 'domhandler';
import { parseDocument } from 'htmlparser2';

import { safeUrl } from './http';
import { nameFromTitle } from './name';

/** A page offers at most this many feeds to choose from (T21). */
export const MAX_FEED_LINKS = 10;
const MAX_TITLE = 100;
const MAX_ICON_URL = 2048;
/** A Feed address longer than this isn't one (the same cap as a typed URL). */
const MAX_FEED_URL = 2048;
/** Only the head is read, and never more than this of the page. */
const MAX_HEAD = 256 * 1024;
/** The head is where these live; the walk stops this deep in hostile markup. */
const MAX_DEPTH = 32;

/** The feed formats a page may advertise, in the order one feed's twins are preferred (FEE-133, FEED-175). */
const FEED_TYPES = ['application/atom+xml', 'application/rss+xml', 'application/feed+json', 'application/json'];

/**
 * A feed a page advertises. `twins`: the same feed's addresses in other formats (FEE-133), so following any of them
 * counts as following it (T22).
 */
export type FeedLink = { url: string; title: string; twins?: string[] };
/** What a site says about itself (T21). */
export type SiteMeta = { name?: string; iconUrl?: string };

const plain = (value: string | undefined, max: number) => {
  const text = (value ?? '').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, max) : undefined;
};

/** Every <link> and <meta> element in the page, depth-limited, plus the <title>'s text. */
function heads(html: string) {
  const links: Element[] = [];
  const metas: Element[] = [];
  let title: string | undefined;
  const walk = (nodes: ChildNode[], depth: number) => {
    if (depth > MAX_DEPTH) return;
    for (const node of nodes) {
      if (!isTag(node)) continue;
      const name = node.name.toLowerCase();
      if (name === 'link') links.push(node);
      else if (name === 'meta') metas.push(node);
      else if (name === 'title' && title === undefined)
        title = node.children.map((child) => ('data' in child ? String(child.data) : '')).join('');
      else if (name !== 'body') walk(node.children, depth + 1);
    }
  };
  // Only the head matters: cut the page at <body> (and at MAX_HEAD) before building a tree.
  const bodyAt = html.search(/<body[\s>]/i);
  const head = html.slice(0, Math.min(bodyAt >= 0 ? bodyAt : html.length, MAX_HEAD));
  walk(parseDocument(head, { decodeEntities: true }).children, 0);
  return { links, metas, title };
}

const rels = (el: Element) => new Set((el.attribs.rel ?? '').toLowerCase().split(/\s+/));

/**
 * The feeds a page advertises with <link rel="alternate">, resolved against the page and
 * checked against the fetch policy (T18): https, a domain-name host, no credentials.
 */
export function findFeedLinks(html: string, pageUrl: string): FeedLink[] {
  const found = new Map<string, FeedLink & { rank: number; folder: string }>();
  for (const link of heads(html).links) {
    if (found.size >= MAX_FEED_LINKS) break;
    const type = (link.attribs.type ?? '').toLowerCase();
    if (!rels(link).has('alternate') || !FEED_TYPES.includes(type)) continue;
    const url = safeUrl(link.attribs.href ?? '', pageUrl);
    if (!url || url.href.length > MAX_FEED_URL || found.has(url.href)) continue;
    const title = plain(link.attribs.title, MAX_TITLE) ?? `${url.host}${url.pathname}`.slice(0, MAX_TITLE);
    const slash = url.pathname.lastIndexOf('/') + 1;
    const name = url.pathname.slice(slash).replace(/\.[a-z0-9]+$/i, '').toLowerCase();
    // Plain JSON is a JSON Feed only when named like a feed (React Native's `feed.json`): WordPress's REST API is too.
    if (type === 'application/json' && !GENERIC_NAMES.has(name)) continue;
    const rank = FEED_TYPES.indexOf(type === 'application/json' ? 'application/feed+json' : type);
    // Only a feed named for its format can have a twin in another format; "reviews.atom" is a feed of its own.
    const folder = GENERIC_NAMES.has(name) ? `${url.host}${url.pathname.slice(0, slash)}` : url.href;
    found.set(url.href, { url: url.href, title, rank, folder });
  }
  return oneFeedPerFormat([...found.values()]).map(({ url, title, twins }) => (twins ? { url, title, twins } : { url, title }));
}

/** File names that say only "this is the feed", in some format: `rss.xml`, `atom.xml`, `feed.xml`, `index.xml`. */
const GENERIC_NAMES = new Set(['rss', 'rss2', 'atom', 'feed', 'index']);

/**
 * One feed offered in several formats, in one folder of one site and named only for its format (`/blog/rss.xml`,
 * `/blog/atom.xml`, `/blog/feed.json`), is one feed, not a choice (FEE-133, FEED-175): Atom is kept, since it requires
 * an id, a date and an author on every entry, else RSS, else JSON Feed, with the others' addresses as its twins. A
 * folder holding anything else (two of one format, say) is left as it is.
 */
function oneFeedPerFormat<T extends FeedLink & { rank: number; folder: string }>(links: T[]): T[] {
  const inFolder = new Map<string, T[]>();
  for (const link of links) inFolder.set(link.folder, [...(inFolder.get(link.folder) ?? []), link]);
  const dropped = new Set<string>();
  const kept = new Map<string, T>();
  for (const group of inFolder.values()) {
    if (group.length < 2 || new Set(group.map((link) => link.rank)).size !== group.length) continue;
    const [best, ...others] = [...group].sort((a, b) => a.rank - b.rank);
    for (const other of others) dropped.add(other.url);
    kept.set(best.url, { ...best, twins: others.map((other) => other.url) });
  }
  return links.filter((link) => !dropped.has(link.url)).map((link) => kept.get(link.url) ?? link);
}

/** What a site says about itself: its name and its icon (T21). */
export function siteMeta(html: string, pageUrl: string): SiteMeta {
  const { links, metas, title } = heads(html);
  const meta = (key: string, value: string) =>
    metas.find((m) => (m.attribs[key] ?? '').toLowerCase() === value)?.attribs.content;
  const stated = plain(meta('property', 'og:site_name'), MAX_TITLE) ?? plain(meta('name', 'application-name'), MAX_TITLE);
  // A name the site states is kept as it is; one from its <title> keeps the part before the tagline (FEE-89).
  const whole = stated ? undefined : plain(title, Infinity);
  const name = stated ?? (whole ? nameFromTitle(whole).slice(0, MAX_TITLE) : undefined);

  const iconHref =
    links.find((l) => rels(l).has('apple-touch-icon'))?.attribs.href ??
    links.find((l) => rels(l).has('icon'))?.attribs.href;
  // The phone loads the icon, so it meets the fetch policy too (T18): no local or IP hosts.
  const icon = iconHref ? safeUrl(iconHref, pageUrl) : null;
  const iconUrl = icon && icon.href.length <= MAX_ICON_URL ? icon.href : undefined;

  const out: SiteMeta = {};
  if (name) out.name = name;
  if (iconUrl) out.iconUrl = iconUrl;
  return out;
}
