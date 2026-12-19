import { isTag, type ChildNode } from 'domhandler';
import { parseDocument } from 'htmlparser2';

import { safeUrl } from './http';
import { boundNesting } from './nesting';
import type { ParsedArticle, ParsedFeed } from './parse';

/** A page offers at most this many groups of links to follow (FEED-228), as Inoreader's web feeds do. */
export const OFFERED_GROUPS = 3;
/** Fewer links than this aren't a group worth following. */
const MIN_GROUP = 3;
/** Each group shows the words of this many of its links. */
const SAMPLES = 3;
/** Adding a page stores at most this many of its links as Articles (FEED-228). */
export const FIRST_LINKS = 30;
/** The links a page Feed remembers seeing, so a check can tell a new one (FEED-229). */
export const MAX_LISTING = 100;
const MAX_URL = 2048;
const MAX_TITLE = 300;
/** Their text is never a link's words. */
const SILENT = new Set(['script', 'style', 'template', 'noscript', 'svg']);

/** A group of a page's links, as adding offers it: its folder's shape, a name to show, and its first links' words. */
export type LinkGroup = { shape: string; name: string; count: number; samples: string[] };

type PageLink = { url: string; text: string };

/** Visible words inside a node, script and style left out. */
function wordsIn(nodes: ChildNode[]): string {
  return nodes
    .map((node) => (isTag(node) ? (SILENT.has(node.name.toLowerCase()) ? '' : wordsIn(node.children)) : 'data' in node && node.type === 'text' ? String(node.data) : ''))
    .join(' ');
}

/** A link's folder and depth: `/chicago/reviews/taan` is `/chicago/reviews/*`. */
function shapeOf(pathname: string): string {
  const folders = pathname.split('/').filter(Boolean).slice(0, -1);
  return folders.length ? `/${folders.join('/')}/*` : '/*';
}

/**
 * The page's links on its own host and under its own path, the page itself left out, each once with its query and hash
 * dropped, in page order. A link's words are the first non-empty ones it's given anywhere on the page. No rule names a site.
 */
function pageLinks(html: string, pageUrl: string): PageLink[] {
  const page = new URL(pageUrl);
  const own = page.pathname.replace(/\/+$/, '');
  const found = new Map<string, string>();
  const walk = (nodes: ChildNode[]) => {
    for (const node of nodes) {
      if (!isTag(node)) continue;
      const name = node.name.toLowerCase();
      if (SILENT.has(name)) continue;
      if (name !== 'a' || node.attribs.href === undefined) {
        walk(node.children);
        continue;
      }
      const url = safeUrl(node.attribs.href, pageUrl);
      if (!url || url.hostname !== page.hostname) continue;
      url.search = '';
      url.hash = '';
      const path = url.pathname.replace(/\/+$/, '');
      if (!path.startsWith(`${own}/`) || url.href.length > MAX_URL) continue;
      const text = wordsIn(node.children).replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE);
      if (!found.get(url.href)) found.set(url.href, text);
    }
  };
  walk(parseDocument(boundNesting(html), { decodeEntities: true }).children);
  return [...found].map(([url, text]) => ({ url, text }));
}

/** The page's links by shape, biggest first; ties keep the page's order. */
function grouped(links: PageLink[]): [string, PageLink[]][] {
  const groups = new Map<string, PageLink[]>();
  for (const link of links) {
    const shape = shapeOf(new URL(link.url).pathname);
    groups.set(shape, [...(groups.get(shape) ?? []), link]);
  }
  return [...groups].sort(([, a], [, b]) => b.length - a.length);
}

/** A path segment's characters; one with a broken escape stays as it is. */
function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** A group's name: its last folder, in words (`best-new` is "Best new"); links at the root are the site's. */
function nameOf(shape: string, host: string): string {
  const folder = shape.split('/').filter((part) => part && part !== '*').pop();
  if (!folder) return host.replace(/^www\./, '');
  const words = decoded(folder).replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What a page offers to follow (FEED-228): its biggest groups of links with at least three each, at most three groups. */
function offered(links: PageLink[]) {
  return grouped(links)
    .filter(([, members]) => members.length >= MIN_GROUP)
    .slice(0, OFFERED_GROUPS);
}

/** The groups of links a page offers to follow (FEED-228), for the User to choose from. */
export function linkGroups(html: string, pageUrl: string): LinkGroup[] {
  const host = new URL(pageUrl).hostname;
  return offered(pageLinks(html, pageUrl)).map(([shape, members]) => ({
    shape,
    name: nameOf(shape, host),
    count: members.length,
    samples: members
      .map(({ text }) => text)
      .filter(Boolean)
      .slice(0, SAMPLES),
  }));
}

/** A link with no words of its own is called by its last folder, in words. */
const titleOf = ({ url, text }: PageLink) => text || nameOf(new URL(url).pathname.replace(/\/+$/, '') + '/*', new URL(url).hostname);

/** The page Feed of these links, in page order: undated Articles titled by their words, to read from their own pages (T8). */
function feedOf(pageUrl: string, links: PageLink[]): ParsedFeed {
  const page = new URL(pageUrl);
  const articles: ParsedArticle[] = links.map((link) => ({ guid: link.url, link: link.url, title: titleOf(link) }));
  return { title: page.hostname.replace(/^www\./, ''), siteUrl: page.origin, articles };
}

/** The page's links in these groups, in page order. */
const inGroups = (links: PageLink[], shapes: readonly string[]) => links.filter(({ url }) => shapes.includes(shapeOf(new URL(url).pathname)));

/**
 * A page read as a Feed of its chosen groups' links (FEED-228): only groups the page offers count, so anything else
 * chosen is ignored. Its first links are its Articles; the listing is every link of those groups, as a check remembers
 * them. Null when none of the chosen groups is offered.
 */
export function linksFeed(html: string, pageUrl: string, chosen: readonly string[]): { feed: ParsedFeed; links: string[]; listing: string[] } | null {
  const links = pageLinks(html, pageUrl);
  const shapes = new Set(offered(links).map(([shape]) => shape));
  const kept = chosen.filter((shape, i) => shapes.has(shape) && chosen.indexOf(shape) === i);
  if (kept.length === 0) return null;
  const followed = inGroups(links, kept);
  return { feed: feedOf(pageUrl, followed.slice(0, FIRST_LINKS)), links: kept, listing: followed.slice(0, MAX_LISTING).map(({ url }) => url) };
}

/**
 * A followed page as a check reads it (FEED-229): every link in its groups, offered or not now, so a group that shrank
 * is still read; at most `MAX_LISTING`, all of them Articles, which storing sorts into new and seen. Null when none of
 * its groups is on the page. Only links are read: never the site's own dates.
 */
export function listedFeed(html: string, pageUrl: string, groups: readonly string[]): { feed: ParsedFeed; listing: string[] } | null {
  const followed = inGroups(pageLinks(html, pageUrl), groups).slice(0, MAX_LISTING);
  return followed.length === 0 ? null : { feed: feedOf(pageUrl, followed), listing: followed.map(({ url }) => url) };
}
