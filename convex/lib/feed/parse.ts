import { isTag, type ChildNode, type Element } from 'domhandler';
import { Effect, Option, Schema } from 'effect';
import { DomUtils, parseDocument } from 'htmlparser2';

import { httpsUrl, NO_BASE } from './blocks';
import { safeUrl } from './http';
import { readDate } from './dates';
import { NotAFeed } from './errors';
import { boundNesting } from './nesting';

/** A fetch keeps a Feed's newest Articles, up to this many (T18). */
export const MAX_ARTICLES = 100;
const MAX_FEED_TITLE = 200;
export const MAX_TITLE = 300;
export const MAX_SUBTITLE = 500;
const MAX_GUID = 500;
export const MAX_IMAGE_URL = 2048;
/** An Article credits at most this many authors, each at most this long (FEE-41). */
const MAX_AUTHORS = 10;
const MAX_AUTHOR = 100;
const EMAIL = /\S+@\S+/g;

export type ParsedArticle = {
  guid: string;
  /** Absent for an untitled Article (FEED-179): a post whose feed gave it text but no title; its text is its `html`. */
  title?: string;
  link?: string;
  subtitle?: string;
  /** When it was published; absent when the feed gives no date that can be read (FEED-173). */
  publishedAt?: number;
  /** The Article's own lead image, from its media or enclosure tags (https only). */
  imageUrl?: string;
  /** The Feed's full text for the Article, still HTML; `htmlToBlocks` cleans it. */
  html?: string;
  /** A titled Article's description as HTML, when that's all its feed gives: its links tell a Brief (`isBrief`). */
  description?: string;
  /** Who wrote it, by name only: an email address is never kept (FEE-41). */
  authors?: string[];
};

export type ParsedFeed = {
  title: string;
  /** The site's origin, from the Feed's own link; never the feed URL, which is a secret (T9). */
  siteUrl?: string;
  /** The feed's own picture: RSS's channel image or Atom's icon, an account's avatar on a profile (FEED-181). */
  imageUrl?: string;
  /** The feed's own link is one page of its site, not its homepage: a profile's feed (FEED-181). */
  ofOnePage?: true;
  articles: ParsedArticle[];
};

/** Whether a feed's own link is one page of its site rather than its homepage (FEED-181). */
function isOnePage(value: string | undefined): boolean {
  const url = httpsUrl(value, NO_BASE);
  return !!url && !url.startsWith(NO_BASE) && new URL(url).pathname.replace(/\/+$/, '') !== '';
}

/** A feed's own picture, when it's one the phone may load: https, a domain-name host, of sensible length (T18). */
function feedImage(value: string | undefined, base: string): string | undefined {
  // A relative picture with no link to resolve it against is none.
  const url = value ? safeUrl(value, base === NO_BASE ? undefined : base) : null;
  return url && url.href.length <= MAX_IMAGE_URL ? url.href : undefined;
}

/** An https image URL of sensible length, or undefined. */
function imageUrl(value: string | undefined, base: string): string | undefined {
  const url = httpsUrl(value, base);
  return url && url.length <= MAX_IMAGE_URL ? url : undefined;
}

/** The origin of an https site link, or undefined. */
function siteOrigin(value: string | undefined): string | undefined {
  const url = httpsUrl(value, NO_BASE);
  return url && !url.startsWith(NO_BASE) ? new URL(url).origin : undefined;
}

const isImage = (el: Element) => (el.attribs.medium ?? '') === 'image' || (el.attribs.type ?? '').startsWith('image/');

/** An Article's own lead image: media:content, media:thumbnail, or an image enclosure. */
function leadImage(entry: Element, base: string): string | undefined {
  const candidates = [
    ...children(entry, 'media:content').filter(isImage).map((el) => el.attribs.url),
    ...children(entry, 'media:thumbnail').map((el) => el.attribs.url),
    ...children(entry, 'enclosure').filter(isImage).map((el) => el.attribs.url),
    ...children(entry, 'link')
      .filter((el) => el.attribs.rel === 'enclosure' && isImage(el))
      .map((el) => el.attribs.href),
  ];
  for (const candidate of candidates) {
    const url = imageUrl(candidate, base);
    if (url) return url;
  }
  return undefined;
}

const clip = (text: string, max: number) => text.slice(0, max);
const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The text of an element, read as plain text. */
function text(el: Element | null | undefined): string {
  return el ? squash(DomUtils.textContent(el)) : '';
}

/** HTML (escaped inside the XML) read as plain text. */
function plain(html: string): string {
  return squash(DomUtils.textContent(parseDocument(boundNesting(html), { decodeEntities: true })));
}

function child(el: Element, name: string): Element | undefined {
  return el.children.find((c): c is Element => isTag(c) && c.name.toLowerCase() === name);
}

function children(el: Element, name: string): Element[] {
  return el.children.filter((c): c is Element => isTag(c) && c.name.toLowerCase() === name);
}

/**
 * A name with any email address taken out: `jane@example.com (Jane Doe)` and
 * `Jane Doe (jane@example.com)` both give "Jane Doe"; brackets that aren't around an email,
 * like "Jane Doe (Editor)", stay as written.
 */
function withoutEmail(text: string): string {
  if (!text.match(EMAIL)) return text;
  const rest = squash(text.replace(EMAIL, '').replace(/\(\s*\)/g, ''));
  const bracketed = rest.match(/^\((.*)\)$/);
  // What separated the name from its email ("Jane Doe, jane@…") goes with it.
  return squash(bracketed ? bracketed[1] : rest).replace(/^[\s,;:<>-]+|[\s,;:<>-]+$/g, '');
}

/**
 * Authors by name, as plain text: emails are removed (RSS `<author>` is often
 * `jane@example.com (Jane Doe)`, which keeps "Jane Doe"), duplicates dropped, and both the
 * count and each name capped. Undefined when nobody is credited.
 */
function authorNames(values: string[]): string[] | undefined {
  const names = new Set<string>();
  for (const value of values) {
    const name = withoutEmail(squash(plain(value)));
    if (name) names.add(clip(name, MAX_AUTHOR));
    if (names.size >= MAX_AUTHORS) break;
  }
  return names.size > 0 ? [...names] : undefined;
}

/** Plain text as HTML (FEED-179): escaped, a blank line between paragraphs and a line break within one. */
function textToHtml(raw: string): string {
  const escape = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return raw
    .split(/\n\s*\n/)
    .map((para) => para.trim())
    .filter(Boolean)
    .map((para) => `<p>${para.split('\n').map((line) => escape(line.trim())).join('<br>')}</p>`)
    .join('');
}

/** Any start or end tag: what tells a description written in HTML (Mastodon) from plain text (Bluesky). */
const TAG = /<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/i;

/** A description as HTML: HTML as written, plain text with its paragraphs kept. */
const asHtml = (raw: string) => (TAG.test(raw) ? raw : textToHtml(raw));

/**
 * An Article from an item's fields, or undefined when it can't be one. An item with no title is kept as an untitled
 * Article when it has text (FEED-179): `text`, its description as HTML, is then its whole content, and it has no
 * Subtitle, which would repeat it.
 */
function article(fields: Omit<ParsedArticle, 'guid'> & { guid: string; text?: string }): ParsedArticle | undefined {
  const guid = clip(fields.guid || fields.link || '', MAX_GUID);
  if (!guid) return undefined;
  const html = fields.title ? fields.html : fields.html || fields.text;
  if (!fields.title && !(html && plain(html))) return undefined;
  const out: ParsedArticle = { guid };
  if (fields.title) out.title = clip(fields.title, MAX_TITLE);
  if (fields.publishedAt !== undefined) out.publishedAt = fields.publishedAt;
  if (fields.link) out.link = fields.link;
  if (fields.title && fields.subtitle) out.subtitle = clip(fields.subtitle, MAX_SUBTITLE);
  if (fields.imageUrl) out.imageUrl = fields.imageUrl;
  if (html) out.html = html;
  else if (fields.text) out.description = fields.text;
  if (fields.authors) out.authors = fields.authors;
  return out;
}

function rssArticle(item: Element, base: string): ParsedArticle | undefined {
  const link = httpsUrl(text(child(item, 'link')), base);
  const description = DomUtils.textContent(child(item, 'description') ?? item).trim();
  return article({
    guid: text(child(item, 'guid')),
    title: plain(text(child(item, 'title'))),
    link,
    subtitle: child(item, 'description') ? plain(description) : undefined,
    publishedAt: readDate(text(child(item, 'pubdate') ?? child(item, 'dc:date'))),
    imageUrl: leadImage(item, base),
    html: child(item, 'content:encoded') ? DomUtils.textContent(child(item, 'content:encoded')!) : undefined,
    text: child(item, 'description') ? asHtml(description) : undefined,
    authors: authorNames([...children(item, 'dc:creator'), ...children(item, 'author')].map((el) => DomUtils.textContent(el))),
  });
}

/** Atom text constructs: `type="html"` holds escaped HTML, `xhtml` holds markup. */
function atomText(el: Element | undefined): string {
  if (!el) return '';
  const type = el.attribs.type;
  if (type === 'xhtml') return plain(DomUtils.getInnerHTML(el, { xmlMode: true }));
  if (type === 'html') return plain(DomUtils.textContent(el));
  return text(el);
}

function atomHtml(el: Element | undefined): string | undefined {
  if (!el) return undefined;
  const type = el.attribs.type;
  if (type === 'xhtml') {
    const div = child(el, 'div');
    return DomUtils.getInnerHTML(div ?? el, { xmlMode: true });
  }
  if (type === 'html') return DomUtils.textContent(el);
  // Plain text content: escape it into a paragraph's worth of HTML.
  const raw = DomUtils.textContent(el);
  return raw ? `<p>${raw.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>` : undefined;
}

function atomArticle(entry: Element, base: string): ParsedArticle | undefined {
  const links = children(entry, 'link');
  const alternate = links.find((l) => !l.attribs.rel || l.attribs.rel === 'alternate');
  return article({
    guid: text(child(entry, 'id')),
    title: atomText(child(entry, 'title')),
    link: httpsUrl(alternate?.attribs.href, base),
    subtitle: atomText(child(entry, 'summary')) || undefined,
    publishedAt: readDate(text(child(entry, 'published') ?? child(entry, 'updated'))),
    imageUrl: leadImage(entry, base),
    html: atomHtml(child(entry, 'content')),
    text: atomHtml(child(entry, 'summary')),
    authors: authorNames(children(entry, 'author').map((el) => DomUtils.textContent(child(el, 'name') ?? []))),
  });
}

const Author = Schema.Struct({ name: Schema.optionalKey(Schema.String) });
const Text = Schema.optionalKey(Schema.String);
/** A JSON Feed item (FEED-175): `_`-prefixed extension keys, like any key not named here, are ignored. */
const decodeJsonItem = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.Union([Schema.String, Schema.Number]),
    url: Text,
    title: Text,
    content_html: Text,
    content_text: Text,
    summary: Text,
    image: Text,
    date_published: Text,
    date_modified: Text,
    authors: Schema.optionalKey(Schema.Array(Author)),
    author: Schema.optionalKey(Author),
  }),
);
/** A JSON Feed, 1.0 or 1.1 (FEED-175); its items are decoded one by one, so one bad item costs only itself. */
const decodeJsonFeed = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      version: Schema.String.check(Schema.isPattern(/^https:\/\/jsonfeed\.org\/version\//)),
      title: Schema.String,
      home_page_url: Text,
      icon: Text,
      items: Schema.Array(Schema.Unknown),
    }),
  ),
);

/** A JSON Feed as the same Feed RSS and Atom give (FEED-175), or undefined when it isn't one. */
function jsonFeed(body: string): ParsedFeed | undefined {
  const feed = Option.getOrUndefined(decodeJsonFeed(body));
  if (!feed) return undefined;
  const base = httpsUrl(feed.home_page_url, NO_BASE) ?? NO_BASE;
  const articles = feed.items.flatMap((raw) => {
    const item = Option.getOrUndefined(decodeJsonItem(raw));
    if (!item) return [];
    const authors = item.authors ?? (item.author ? [item.author] : []);
    return (
      article({
        guid: String(item.id),
        title: plain(item.title ?? ''),
        link: httpsUrl(item.url, base),
        subtitle: item.summary ? plain(item.summary) : undefined,
        publishedAt: readDate(item.date_published ?? item.date_modified ?? ''),
        imageUrl: imageUrl(item.image, base),
        html: item.content_html || (item.content_text ? textToHtml(item.content_text) : undefined),
        authors: authorNames(authors.flatMap((author) => author.name ?? [])),
      }) ?? []
    );
  });
  const picture = feedImage(feed.icon, base);
  return {
    title: clip(plain(feed.title), MAX_FEED_TITLE),
    siteUrl: siteOrigin(feed.home_page_url),
    ...(picture ? { imageUrl: picture } : {}),
    ...(isOnePage(feed.home_page_url) ? { ofOnePage: true as const } : {}),
    articles,
  };
}

/**
 * Reads an RSS 2.0, Atom or JSON Feed document into a Feed and its newest Articles. Custom DOCTYPE
 * entities are never expanded, and every field is capped. Undated Articles follow the dated ones, in feed order:
 * storing them decides when they count from (FEED-173).
 */
export const parseFeed = Effect.fnUntraced(function* (xml: string) {
  const body = xml.trimStart();
  if (body.startsWith('{')) {
    const json = jsonFeed(body);
    return json ? newestFirst(json) : yield* new NotAFeed();
  }
  // Hostile nesting is cut before parsing, which costs the square of the depth (FEE-57, Q8).
  const document = parseDocument(boundNesting(xml, { xml: true }), { xmlMode: true, decodeEntities: true });
  const root = document.children.find(isTag);
  const name = root?.name.toLowerCase();

  let feed: ParsedFeed;
  if (root && name === 'rss') {
    const channel = child(root, 'channel');
    if (!channel) return yield* new NotAFeed();
    const base = httpsUrl(text(child(channel, 'link')), NO_BASE) ?? NO_BASE;
    const image = child(channel, 'image');
    feed = {
      title: clip(plain(text(child(channel, 'title'))), MAX_FEED_TITLE),
      siteUrl: siteOrigin(text(child(channel, 'link'))),
      imageUrl: feedImage(text(image && child(image, 'url')), base),
      ...(isOnePage(text(child(channel, 'link'))) ? { ofOnePage: true as const } : {}),
      articles: children(channel, 'item').flatMap((item) => rssArticle(item, base) ?? []),
    };
  } else if (root && name === 'feed') {
    const self = children(root, 'link').find((l) => !l.attribs.rel || l.attribs.rel === 'alternate');
    const base = httpsUrl(self?.attribs.href, NO_BASE) ?? NO_BASE;
    feed = {
      title: clip(atomText(child(root, 'title')), MAX_FEED_TITLE),
      siteUrl: siteOrigin(self?.attribs.href),
      imageUrl: feedImage(text(child(root, 'icon')), base),
      ...(isOnePage(self?.attribs.href) ? { ofOnePage: true as const } : {}),
      articles: children(root, 'entry').flatMap((entry) => atomArticle(entry, base) ?? []),
    };
  } else {
    return yield* new NotAFeed();
  }

  if (!feed.imageUrl) delete feed.imageUrl;
  return newestFirst(feed);
});

/** A Feed's newest Articles first, at most `MAX_ARTICLES`. */
function newestFirst(feed: ParsedFeed): ParsedFeed {
  feed.articles.sort((a, b) => (b.publishedAt ?? -Infinity) - (a.publishedAt ?? -Infinity) || 0);
  feed.articles = feed.articles.slice(0, MAX_ARTICLES);
  return feed;
}

/** An element's class names. */
const classesOf = (el: Element) => new Set((el.attribs.class ?? '').split(/\s+/).filter(Boolean));
/** Whether an element is a microformat of its own (`h-entry`, `h-card`): what's inside it is its, not its parent's. */
const isRoot = (el: Element) => [...classesOf(el)].some((name) => /^h-[a-z]+(?:-[a-z]+)*$/.test(name));

/** The microformats among `nodes` that sit inside no other one. */
function rootsIn(nodes: ChildNode[]): Element[] {
  return nodes.flatMap((node) => (!isTag(node) ? [] : isRoot(node) ? [node] : rootsIn(node.children)));
}

/** A microformat's own property `name` (`p-name`, `u-url`): the first element carrying it, never inside a nested one. */
function property(nodes: ChildNode[], name: string): Element | undefined {
  for (const node of nodes) {
    if (!isTag(node)) continue;
    if (classesOf(node).has(name)) return node;
    const found = isRoot(node) ? undefined : property(node.children, name);
    if (found) return found;
  }
  return undefined;
}

/** A `u-` property's address, as microformats2 reads it: a link's href, else the element's text. */
const urlOf = (el: Element | undefined) => (el ? (el.attribs.href ?? text(el)) : undefined);
/** A `dt-` property's date: a <time>'s datetime, else the element's text. */
const dateOf = (el: Element | undefined) => (el ? (el.attribs.datetime ?? text(el)) : '');

/**
 * Reads the posts a web page marks up with microformats as a Feed (FEED-164): the entries of its h-feed, else its own
 * h-entries. An entry is an Article only with a link (https), a title and a date; its excerpt is its Subtitle.
 * Title-less entries wait on the rule for posts without a title (FEED-165). A page with none is not a feed.
 */
export const parseHFeed = Effect.fnUntraced(function* (html: string, pageUrl: string) {
  // Hostile nesting is cut before parsing, as for a feed (FEE-57, Q8).
  const document = parseDocument(boundNesting(html), { decodeEntities: true });
  const roots = rootsIn(document.children);
  const hFeed = roots.find((root) => classesOf(root).has('h-feed'));
  const entries = (hFeed ? rootsIn(hFeed.children) : roots).filter((root) => classesOf(root).has('h-entry'));
  const articles = entries.flatMap((entry) => {
    const link = httpsUrl(urlOf(property(entry.children, 'u-url')), pageUrl);
    const title = text(property(entry.children, 'p-name'));
    const publishedAt = readDate(dateOf(property(entry.children, 'dt-published')));
    if (!link || !title || publishedAt === undefined) return [];
    return article({ guid: link, link, title, publishedAt, subtitle: text(property(entry.children, 'p-summary')) || undefined }) ?? [];
  });
  if (articles.length === 0) return yield* new NotAFeed();
  const pageTitle = text(DomUtils.findOne((el) => el.name === 'title', document.children));
  const title = (hFeed && text(property(hFeed.children, 'p-name'))) || pageTitle || new URL(pageUrl).hostname;
  return newestFirst({ title: clip(title, MAX_FEED_TITLE), siteUrl: new URL(pageUrl).origin, articles });
});
