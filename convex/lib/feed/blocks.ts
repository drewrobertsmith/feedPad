import { isTag, isText, type ChildNode, type Element } from 'domhandler';
import { parseDocument } from 'htmlparser2';

import { codeLines, type CodeToken } from './code';
import { boundNesting } from './nesting';
import { embeddedPost, type EmbeddedPost, type PostSite } from './post';
import { videoOf, type Video, type VideoPressVideo } from './video';

/**
 * An Article's content as feedPad stores it (T17): a few kinds of block, never HTML.
 * The block format is the allowlist, so nothing else from a page can reach the app (Q8).
 */
export type Span = { text: string; bold?: true; italic?: true; href?: string };

export type OmittedKind = 'video' | 'table' | 'embed' | 'code' | 'other';

export type Block =
  | { type: 'paragraph'; spans: Span[] }
  | { type: 'heading'; spans: Span[] }
  | { type: 'list'; ordered: boolean; items: Span[][] }
  | { type: 'quote'; paragraphs: Span[][] }
  | { type: 'image'; src: string; alt?: string; caption?: string; width?: number; height?: number }
  /** Code, line by line, each token keeping the role its source gave it (FEE-149). */
  | { type: 'code'; lines: CodeToken[][] }
  /** A post from another site, embedded: where it's from, who posted it and the way to it (FEE-151). */
  | { type: 'post'; site: PostSite; url: string; author?: string; handle?: string; paragraphs: Span[][] }
  /** A video to play in place: a file, or a YouTube or Vimeo player by its id (FEE-150). */
  | Video
  | { type: 'omitted'; kind: OmittedKind };

export type Content = { blocks: Block[]; omitted: OmittedKind[] };

/** A block as read from HTML, before it's stored: a VideoPress video still waits to be looked up (FEED-222). */
export type ParsedBlock = Block | VideoPressVideo;
/** Content as read from HTML; `withVideos` makes it storable. */
export type ParsedContent = { blocks: ParsedBlock[]; omitted: OmittedKind[] };

/** Caps on what one Article can store; past them the rest is noted as omitted. */
export const MAX_BLOCKS = 500;
/**
 * The stored JSON of one Article's blocks, in characters, overhead included. At most three
 * bytes a character, it keeps an Article well under Convex's 1 MiB document limit.
 */
export const MAX_SIZE = 250_000;
/**
 * Articles deleted per transaction, with their bodies. A body can reach about 750 KB (MAX_SIZE at
 * three bytes a character), so 16 keep a batch under the 16 MiB a transaction may read and write.
 */
export const DELETE_BATCH = 16;
/** Entries in one list, or paragraphs in one quote. */
export const MAX_ENTRIES = 1000;
/** Nesting deeper than this is hostile, not writing; it's left out rather than walked. */
export const MAX_DEPTH = 64;
/** Spans per block or list item; past it the rest is kept as plain text. Convex arrays hold 8192. */
export const MAX_SPANS = 1000;
const MAX_ALT = 300;

type Node = ChildNode;

/** Dropped with everything inside them, leaving nothing behind. */
const DROPPED = new Set([
  'script', 'style', 'noscript', 'template', 'head', 'title', 'meta', 'link', 'base',
  'form', 'input', 'button', 'select', 'textarea', 'option', 'label', 'svg', 'math', 'map', 'area',
]);

/** An inline style that hides its element: `display: none` or `visibility: hidden`, `!important` or not. */
const HIDING_STYLE = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!\s*important\s*)?(?:;|$)/i;

/**
 * Dropped with everything inside it: outside the allowlist, or hidden by the page, as an email hides the preview line
 * at its top (FEED-205).
 */
function isDropped(el: Element): boolean {
  if (DROPPED.has(tagName(el))) return true;
  const { hidden, style } = el.attribs;
  return hidden !== undefined || el.attribs['aria-hidden']?.trim().toLowerCase() === 'true' || (style !== undefined && HIDING_STYLE.test(style));
}

/** Replaced by an omitted block of their kind (T17). A Map: tag names can be `constructor`. */
const OMITTED = new Map<string, OmittedKind>([
  ['video', 'video'], ['audio', 'embed'], ['iframe', 'embed'], ['object', 'embed'], ['embed', 'embed'],
  ['canvas', 'embed'], ['table', 'table'],
]);

const tagName = (node: Element) => node.name.toLowerCase();

const CELLS = new Set(['td', 'th']);
/** Parts only a table of data has: headers, a caption, column groups (FEED-205). */
const DATA_PARTS = new Set(['th', 'thead', 'tfoot', 'caption', 'col', 'colgroup']);

/** The elements of `table` itself, depth-limited, not those of a table inside it, and whether it holds one. */
function partsOf(table: Element): { parts: Element[]; nested: boolean } {
  const parts: Element[] = [];
  let nested = false;
  const walk = (nodes: Node[], depth: number) => {
    if (depth > MAX_DEPTH) return;
    for (const node of nodes) {
      if (!isTag(node)) continue;
      if (tagName(node) === 'table') {
        nested = true;
        continue;
      }
      parts.push(node);
      walk(node.children, depth + 1);
    }
  };
  walk(table.children, 0);
  return { parts, nested };
}

/**
 * A table that holds data, not one that lays out a page, as emails do (FEED-205): Readability's test (Firefox's
 * Reader View), from the HTML and ARIA standards. Only data tables are omitted (T17); a layout table is read like a div.
 */
function isDataTable(table: Element): boolean {
  const role = table.attribs.role?.trim().toLowerCase();
  if (role === 'presentation' || role === 'none') return false;
  if (table.attribs.summary?.trim()) return true;
  const { parts, nested } = partsOf(table);
  if (parts.some((part) => DATA_PARTS.has(tagName(part)))) return true;
  if (nested) return false;
  const rows = parts.filter((part) => tagName(part) === 'tr');
  // A loop, not Math.max(...): a hostile table's rows would overflow the stack as arguments.
  let columns = 0;
  for (const row of rows) columns = Math.max(columns, row.children.filter((cell) => isTag(cell) && CELLS.has(tagName(cell))).length);
  if (rows.length <= 1 || columns <= 1) return false;
  return rows.length * columns >= 10;
}

/** The kind an element is omitted as, or undefined when it isn't: a layout table is read, not omitted (FEED-205). */
function omittedKindOf(el: Element): OmittedKind | undefined {
  const kind = OMITTED.get(tagName(el));
  return kind === 'table' && !isDataTable(el) ? undefined : kind;
}

/** The first element under `nodes` (depth-limited) that `test` accepts. */
function findFirst(nodes: Node[], test: (el: Element) => boolean, depth = 0): Element | undefined {
  if (depth > MAX_DEPTH) return undefined;
  for (const node of nodes) {
    if (!isTag(node) || isDropped(node)) continue;
    if (test(node)) return node;
    const found = findFirst(node.children, test, depth + 1);
    if (found) return found;
  }
  return undefined;
}

/** Every element under `nodes` (depth-limited) that `test` accepts. */
function findAll(nodes: Node[], test: (el: Element) => boolean, depth = 0, out: Element[] = []): Element[] {
  if (depth > MAX_DEPTH) return out;
  for (const node of nodes) {
    if (!isTag(node) || isDropped(node)) continue;
    if (test(node)) out.push(node);
    findAll(node.children, test, depth + 1, out);
  }
  return out;
}

/** The plain text under `nodes`, depth-limited. */
function textOf(nodes: Node[], depth = 0): string {
  if (depth > MAX_DEPTH) return '';
  return nodes.map((node) => (isText(node) ? node.data : isTag(node) && !isDropped(node) ? textOf(node.children, depth + 1) : '')).join('');
}

const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const BOLD = new Set(['strong', 'b']);
const ITALIC = new Set(['em', 'i', 'cite']);

/** A base for resolving links when a Feed gives no address of its own; it resolves nothing real. */
export const NO_BASE = 'https://invalid.invalid/';

/**
 * Longer than this, a URL is hostile, not an address: it's dropped. A link's address is copied
 * into each of its spans, so one 2 MB href made the cleaner build gigabytes of JSON (FEE-68).
 */
export const MAX_URL = 2048;

/** An `https:` URL resolved against the Article's address, at most `MAX_URL` long, or undefined. */
export function httpsUrl(value: string | undefined, base: string): string | undefined {
  if (!value || value.length > MAX_URL) return undefined;
  try {
    const url = new URL(value.trim(), base);
    // A relative address in a Feed with no address of its own resolves to nothing real.
    const ok = url.protocol === 'https:' && !url.href.startsWith(NO_BASE) && url.href.length <= MAX_URL;
    return ok ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function dimension(value: string | undefined): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined;
}

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ');
}

/** Converts a Feed's HTML into blocks, dropping everything outside the allowlist. */
export function htmlToBlocks(html: string, base: string): ParsedContent {
  const blocks: ParsedBlock[] = [];
  const omitted: OmittedKind[] = [];
  let size = 2; // the array's brackets
  let full = false;

  const markFull = () => {
    if (full) return;
    full = true;
    blocks.push({ type: 'omitted', kind: 'other' });
    omitted.push('other');
  };

  const push = (block: ParsedBlock) => {
    if (full) return;
    const blockSize = JSON.stringify(block).length + 1;
    if (blocks.length >= MAX_BLOCKS || size + blockSize > MAX_SIZE) return markFull();
    size += blockSize;
    blocks.push(block);
    if (block.type === 'omitted') omitted.push(block.kind);
  };

  /** Inline content of `nodes` as spans, trimmed, with neighbouring like spans merged. */
  const spansOf = (nodes: Node[], style: Omit<Span, 'text'> = {}): Span[] => {
    const out: Span[] = [];
    // Past MAX_SPANS, `tidy` folds the rest into plain text, so no more addresses are worth linking.
    let room = MAX_SPANS;
    const walk = (list: Node[], current: Omit<Span, 'text'>, depth: number) => {
      if (depth > MAX_DEPTH) return;
      for (const node of list) {
        if (isText(node)) {
          const text = collapse(node.data);
          if (!text) continue;
          // One at a time: a text full of addresses makes too many spans to spread into one call (FEED-188).
          if (current.href) out.push({ text, ...current });
          else
            for (const span of linked(text, current, room)) {
              if (span.href) room -= 1;
              out.push(span);
            }
        } else if (isTag(node)) {
          const name = tagName(node);
          if (isDropped(node) || omittedKindOf(node) || name === 'img') continue;
          if (name === 'br') {
            out.push({ text: ' ', ...current });
            continue;
          }
          const next = { ...current };
          if (BOLD.has(name)) next.bold = true;
          if (ITALIC.has(name)) next.italic = true;
          if (name === 'a') {
            const href = httpsUrl(node.attribs.href, base);
            delete next.href;
            if (href) next.href = href;
          }
          walk(node.children, next, depth + 1);
        }
      }
    };
    walk(nodes, style, 0);
    return tidy(out);
  };

  const imageOf = (img: Element, caption?: string) => {
    const src = httpsUrl(img.attribs.src, base);
    const width = dimension(img.attribs.width);
    const height = dimension(img.attribs.height);
    // Tracking pixels: images drawn at a couple of pixels or less.
    if (!src || (width !== undefined && width <= 2) || (height !== undefined && height <= 2)) return;
    const alt = img.attribs.alt ? collapse(img.attribs.alt).trim().slice(0, MAX_ALT) : undefined;
    const block: Block = { type: 'image', src };
    if (alt) block.alt = alt;
    if (caption) block.caption = caption;
    if (width) block.width = width;
    if (height) block.height = height;
    push(block);
  };

  /** An embedded post, its paragraphs held to the same caps as a quote's (FEE-151). */
  const pushPost = ({ paragraphs, ...post }: EmbeddedPost) =>
    push({ type: 'post', ...post, paragraphs: capped(paragraphs.map((nodes) => spansOf(nodes)).filter((spans) => spans.length > 0)) });
  /** The post a figure holds, when it's an embed card. */
  const postIn = (nodes: Node[]) => {
    const quote = findFirst(nodes, (el) => tagName(el) === 'blockquote');
    return quote ? embeddedPost(quote) : undefined;
  };

  /** Loose inline nodes collected between blocks, flushed as one paragraph. */
  let pending: Node[] = [];
  const flush = () => {
    const spans = spansOf(pending);
    pending = [];
    if (spans.length) push({ type: 'paragraph', spans });
  };

  /** Up to MAX_ENTRIES, noting the rest as omitted. */
  const capped = <T,>(entries: T[]): T[] => {
    if (entries.length <= MAX_ENTRIES) return entries;
    overflowed = true;
    return entries.slice(0, MAX_ENTRIES);
  };
  let overflowed = false;

  const blockWalk = (nodes: Node[], depth: number) => {
    if (depth > MAX_DEPTH) return markFull();
    for (const node of nodes) {
      if (full) return;
      if (!isTag(node)) {
        if (isText(node)) pending.push(node);
        continue;
      }
      const name = tagName(node);
      const children = node.children;
      const omittedKind = omittedKindOf(node);
      if (isDropped(node)) continue;
      if (omittedKind) {
        flush();
        push(videoOf(node, base, MAX_URL) ?? { type: 'omitted', kind: omittedKind });
      } else if (name === 'pre') {
        flush();
        const { lines, cut } = codeLines(node, { maxLines: MAX_ENTRIES, maxColoured: MAX_SPANS, maxDepth: MAX_DEPTH - depth });
        if (lines.length) push({ type: 'code', lines });
        if (cut) overflowed = true;
      } else if (name === 'p') {
        flush();
        const spans = spansOf(children);
        if (spans.length) push({ type: 'paragraph', spans });
        // Images inside a paragraph still count, and so do its videos and embeds (FEE-150).
        for (const img of findAll(children, (el) => tagName(el) === 'img')) imageOf(img);
        for (const media of findAll(children, (el) => omittedKindOf(el) !== undefined)) {
          push(videoOf(media, base, MAX_URL) ?? { type: 'omitted', kind: omittedKindOf(media)! });
        }
      } else if (HEADINGS.has(name)) {
        flush();
        const spans = spansOf(children);
        if (spans.length) push({ type: 'heading', spans });
      } else if (name === 'ul' || name === 'ol') {
        flush();
        const items = capped(
          children
            .filter((child): child is Element => isTag(child) && tagName(child) === 'li')
            .map((li) => spansOf(li.children))
            .filter((spans) => spans.length > 0),
        );
        if (items.length) push({ type: 'list', ordered: name === 'ol', items });
      } else if (name === 'blockquote' && embeddedPost(node)) {
        flush();
        pushPost(embeddedPost(node)!);
      } else if (name === 'blockquote') {
        flush();
        const inner = children.filter((child): child is Element => isTag(child) && tagName(child) === 'p');
        const paragraphs = capped(
          (inner.length ? inner.map((p) => spansOf(p.children)) : [spansOf(children)]).filter((spans) => spans.length > 0),
        );
        if (paragraphs.length) push({ type: 'quote', paragraphs });
      } else if (name === 'figure' && postIn(children)) {
        // An embed card (Ghost's `kg-embed-card`) holding a post from another site (FEE-151).
        flush();
        pushPost(postIn(children)!);
      } else if (name === 'figure') {
        flush();
        const figcaption = findFirst(children, (el) => tagName(el) === 'figcaption');
        const caption = figcaption ? collapse(textOf(figcaption.children)).trim() : undefined;
        const img = findFirst(children, (el) => tagName(el) === 'img');
        const media = findFirst(children, (el) => omittedKindOf(el) !== undefined);
        // A video card (Ghost's `kg-video-card`, `kg-embed-card`) plays its video, even beside a poster image (FEE-150).
        const video = media ? videoOf(media, base, MAX_URL) : undefined;
        if (video) push(video);
        else if (img) imageOf(img, caption || undefined);
        else if (media) push({ type: 'omitted', kind: omittedKindOf(media)! });
      } else if (name === 'img') {
        flush();
        imageOf(node);
      } else if (isInline(name)) {
        pending.push(node);
      } else {
        // A container (div, section, article…): its children are blocks of their own.
        flush();
        blockWalk(children, depth + 1);
        flush();
      }
      if (overflowed) markFull();
    }
  };

  // Nesting past any real page's is cut before parsing, and what it cut is noted as left out (FEE-57).
  const bounded = boundNesting(html);
  blockWalk(parseDocument(bounded, { decodeEntities: true }).children, 0);
  flush();
  if (bounded.length < html.length) markFull();
  return { blocks, omitted };
}

const INLINE = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'code', 'data', 'del', 'dfn', 'em', 'i', 'ins', 'kbd', 'mark',
  'q', 's', 'samp', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr',
]);

function isInline(name: string): boolean {
  return INLINE.has(name);
}

/**
 * An `https:` address written as plain text (FEED-188), as in a link post's "[Link: title | https://… | source]".
 * It ends at a space, a quote, a bracket or a bar; punctuation that ends a sentence is trimmed off after.
 */
const BARE_ADDRESS = /https:\/\/[^\s"'<>()[\]{}|]+/g;
const TRAILING = /[.,;:!?]+$/;

/**
 * `text` as spans in `style`, each https address in it a link (FEED-188), up to `room` of them; one past `MAX_URL`
 * stays text.
 */
function linked(text: string, style: Omit<Span, 'text'>, room: number): Span[] {
  const out: Span[] = [];
  let from = 0;
  for (const match of text.matchAll(BARE_ADDRESS)) {
    if (room === 0) break;
    const address = match[0].replace(TRAILING, '');
    const href = httpsUrl(address, NO_BASE);
    if (!href) continue;
    if (match.index > from) out.push({ text: text.slice(from, match.index), ...style });
    out.push({ text: address, ...style, href });
    room -= 1;
    from = match.index + address.length;
  }
  if (from < text.length) out.push({ text: text.slice(from), ...style });
  return out;
}

function sameStyle(a: Span, b: Span): boolean {
  return a.bold === b.bold && a.italic === b.italic && a.href === b.href;
}

/** Merges neighbouring spans of one style, and trims the run's ends. */
function tidy(spans: Span[]): Span[] {
  // Each run's texts are joined once at its end: collapsing the run's text on every merge
  // rescanned it each time, so 2 MB of like spans took a second (FEE-68).
  const merged: Span[] = [];
  const runs: string[][] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && sameStyle(last, span)) runs[runs.length - 1].push(span.text);
    else {
      merged.push({ ...span });
      runs.push([span.text]);
    }
  }
  merged.forEach((span, i) => {
    if (runs[i].length > 1) span.text = collapse(runs[i].join(''));
  });
  if (merged.length > MAX_SPANS) {
    const rest = merged.splice(MAX_SPANS - 1);
    merged.push({ text: rest.map((span) => span.text).join('') });
  }
  if (merged.length) {
    merged[0].text = merged[0].text.trimStart();
    merged[merged.length - 1].text = merged[merged.length - 1].text.trimEnd();
  }
  return merged.filter((span) => span.text.length > 0);
}
