import { isTag, isText, type ChildNode, type Element } from 'domhandler';

/**
 * Posts from other sites embedded in an Article (FEE-151): X's and Instagram's embeds arrive as blockquotes, which
 * read like any quote. Recognised by their class and a link that really is a post on that site, one keeps where it's
 * from (the site, named as its brand guide asks), who posted it, and a clean link to it, so the Reading view can say
 * it's someone else's and offer the way there. Nothing else of the embed survives: no script, style or tracking.
 */
export type PostSite = 'X' | 'Instagram';
export type EmbeddedPost = { site: PostSite; url: string; author?: string; handle?: string; paragraphs: ChildNode[][] };

/** Longer than this, an author's name isn't one. */
const MAX_AUTHOR = 100;
/** An X handle: up to 15 letters, digits or underscores. */
const X_HANDLE = /^@\w{1,15}$/;
/** An X post's address, on x.com or twitter.com: `/<handle>/status/<id>`. */
const X_HOSTS = new Set(['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com', 'mobile.x.com']);
const X_POST = /^\/(\w{1,15})\/status\/(\d{1,25})\/?$/;
/** An Instagram post's address: `/p/<id>`, `/reel/<id>` or `/tv/<id>`. */
const INSTAGRAM_HOSTS = new Set(['instagram.com', 'www.instagram.com']);
const INSTAGRAM_POST = /^\/(p|reel|tv)\/([\w-]{1,64})\/?$/;
/** X's stand-in for a post's photo or video, which can't be shown here. */
const X_MEDIA = /^pic\.(twitter|x)\.com\//;

const classes = (element: Element) => (element.attribs.class ?? '').split(/\s+/);
const textOf = (nodes: ChildNode[]): string =>
  nodes.map((node) => (isText(node) ? node.data : isTag(node) ? textOf(node.children) : '')).join('');

function parse(href: string | undefined): URL | undefined {
  if (!href) return undefined;
  try {
    const url = new URL(href.trim());
    return url.protocol === 'https:' ? url : undefined;
  } catch {
    return undefined;
  }
}

/** The post an X link points to, at its x.com address without tracking, or undefined. */
function xPost(href: string | undefined): string | undefined {
  const url = parse(href);
  const match = url && X_HOSTS.has(url.hostname) ? X_POST.exec(url.pathname) : null;
  return match ? `https://x.com/${match[1]}/status/${match[2]}` : undefined;
}

/** The post an Instagram link points to, without tracking, or undefined. */
function instagramPost(href: string | undefined): string | undefined {
  const url = parse(href);
  const match = url && INSTAGRAM_HOSTS.has(url.hostname) ? INSTAGRAM_POST.exec(url.pathname) : null;
  return match ? `https://www.instagram.com/${match[1]}/${match[2]}/` : undefined;
}

/** An X embed: its paragraphs, the "— Name (@handle)" line after them, and the last link, to the post. */
function fromX(quote: Element): EmbeddedPost | undefined {
  const links = quote.children.filter((node): node is Element => isTag(node) && node.name === 'a');
  const url = xPost(links.at(-1)?.attribs.href);
  if (!url) return undefined;
  const paragraphs = quote.children
    .filter((node): node is Element => isTag(node) && node.name === 'p')
    .map((p) => p.children.filter((node) => !(isTag(node) && node.name === 'a' && X_MEDIA.test(textOf(node.children).trim()))));
  const byline = quote.children
    .filter(isText)
    .map((node) => node.data)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const match = /^[—–-]\s*(.+?)\s*\(([^()]+)\)$/.exec(byline);
  const post: EmbeddedPost = { site: 'X', url, paragraphs };
  if (match && match[1]!.length <= MAX_AUTHOR) post.author = match[1]!;
  if (match && X_HANDLE.test(match[2]!)) post.handle = match[2]!;
  return post;
}

/** An Instagram embed: only its link, since its words arrive by script. */
function fromInstagram(quote: Element): EmbeddedPost | undefined {
  const url = instagramPost(quote.attribs['data-instgrm-permalink']);
  return url ? { site: 'Instagram', url, paragraphs: [] } : undefined;
}

/** The embedded post a blockquote is, or undefined when it's an ordinary quote (or only claims to be a post). */
export function embeddedPost(quote: Element): EmbeddedPost | undefined {
  const names = classes(quote);
  if (names.includes('twitter-tweet')) return fromX(quote);
  if (names.includes('instagram-media')) return fromInstagram(quote);
  return undefined;
}
