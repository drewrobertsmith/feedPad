import { Readability } from '@mozilla/readability';
import { Effect, Option, Schema } from 'effect';
import { parseHTML } from 'linkedom';

import { htmlToBlocks, httpsUrl, type ParsedContent } from './blocks';
import type { FetchError } from './errors';
import { FeedHttp } from './http';
import { beforeSiteName } from './name';
import { MAX_IMAGE_URL, MAX_SUBTITLE, MAX_TITLE } from './parse';
import type { ExtractOutcome } from './validators';
import { boundNesting } from './nesting';
import { revealStreamed } from './streamed';
import { withImageSizes } from './sizes';
import { withVideos } from './thumbnails';

export type { ExtractOutcome };

/** What a page read comes to before its videos are asked of their providers (FEED-222): `withVideos` makes it storable. */
export type ParsedExtract = Exclude<ExtractOutcome, { _tag: 'Extracted' }> | ({ _tag: 'Extracted'; imageUrl?: string } & ParsedContent);

/**
 * Less text than this isn't the Article: it's a teaser, a paywall's opening lines, or a page
 * that isn't an Article at all. The Reading view falls back to the Subtitle instead (Q6).
 */
export const MIN_ARTICLE_TEXT = 300;
/** JSON-LD is walked this deep, and no deeper, in hostile markup. */
const MAX_JSON_DEPTH = 8;

/** The page's own lead image (`og:image`, else `twitter:image`), https only (T18). */
function pageImage(document: Document, base: string): string | undefined {
  const content =
    document.querySelector('meta[property="og:image"]')?.getAttribute('content') ??
    document.querySelector('meta[name="twitter:image"]')?.getAttribute('content') ??
    undefined;
  const url = httpsUrl(content, base);
  return url && url.length <= MAX_IMAGE_URL ? url : undefined;
}

/** A meta tag's words, in one line, at most `max`; none when it's empty. */
function metaText(document: Document, selector: string, max: number): string | undefined {
  const content = document.querySelector(selector)?.getAttribute('content') ?? undefined;
  return content?.replace(/\s+/g, ' ').trim().slice(0, max).trim() || undefined;
}

/**
 * The page's own title and Subtitle (FEED-231): `og:title`, else `<title>`, before it names the site, and
 * `og:description`. Only an Article from a followed page's links takes them; nothing on the page dates it.
 */
function pageWords(document: Document): { title?: string; subtitle?: string } {
  const raw = metaText(document, 'meta[property="og:title"]', MAX_TITLE * 2) ?? (document.querySelector('title')?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const title = raw ? beforeSiteName(raw).slice(0, MAX_TITLE).trim() : undefined;
  const subtitle = metaText(document, 'meta[property="og:description"]', MAX_SUBTITLE);
  return { ...(title ? { title } : {}), ...(subtitle ? { subtitle } : {}) };
}

/** A JSON-LD script's text, decoded as JSON: untrusted, so anything else is no answer at all (FEE-112). */
const decodeJsonLd = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

/** Whether a JSON-LD value says the content isn't free to read anywhere inside it, at most `MAX_JSON_DEPTH` deep. */
function saysPaywalled(value: Schema.Json, depth = 0): boolean {
  if (depth > MAX_JSON_DEPTH || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((item: Schema.Json) => saysPaywalled(item, depth + 1));
  return Object.entries(value).some(
    ([key, inner]) =>
      (key === 'isAccessibleForFree' && (inner === false || String(inner).toLowerCase() === 'false')) ||
      saysPaywalled(inner, depth + 1),
  );
}

/** A page that declares, the way publishers do for search engines, that it's behind a paywall. */
function paywalled(document: Document): boolean {
  return [...document.querySelectorAll('script[type="application/ld+json"]')].some((script) =>
    Option.exists(decodeJsonLd(script.textContent ?? ''), (json) => saysPaywalled(json)),
  );
}

/**
 * What Readability would spoil, made for prose as it is: code, whose classes carry each token's role and whose
 * highlighter draws blank lines as empty elements (FEE-149), and embedded posts, whose classes and permalink say
 * where they're from (FEE-151), and videos, whose players it drops when it doesn't know them (FEE-150).
 */
const KEPT_FROM_READABILITY =
  'pre, blockquote.twitter-tweet, blockquote.instagram-media, video, iframe[src*="youtube"], iframe[src*="vimeo.com"], ' +
  'iframe[src*="videopress.com"], iframe[src*="tiktok.com"]';

/**
 * Sets aside what Readability would spoil while it runs. Each outermost match waits behind a marker holding a token no
 * page can guess; the function returned puts each back in Readability's result, for the cleaner to read.
 */
function setAsideFromReadability(document: Document): (content: string) => string {
  const token = `fskept${Math.random().toString(36).slice(2)}x`;
  const kept: string[] = [];
  for (const pre of [...document.querySelectorAll(KEPT_FROM_READABILITY)]) {
    if (pre.parentElement?.closest(KEPT_FROM_READABILITY)) continue;
    const marker = document.createElement('pre');
    marker.textContent = `${token}${kept.length}`;
    kept.push(pre.outerHTML);
    pre.replaceWith(marker);
  }
  const markers = new RegExp(`<pre[^>]*>${token}(\\d+)</pre>`, 'g');
  return (content) => (kept.length ? content.replace(markers, (_, i: string) => kept[Number(i)] ?? '') : content);
}

/**
 * The Article on a web page, for a Feed that carries only its summary (T8): Readability finds
 * the main content, and the Feed's own cleaner turns it into blocks, so a page's markup is held
 * to the same allowlist as a Feed's (T17, Q8). A page with no Article, too little text, or a
 * declared paywall fails, and so does anything that throws: nothing here throws.
 */
export function extractFromPage(html: string, url: string): ParsedExtract {
  try {
    // Hostile nesting is cut first: linkedom's parser costs the square of the depth (FEE-57, Q8).
    let { document } = parseHTML(boundNesting(html));
    // A streamed page's content is moved out of its hidden blocks (FEE-145); moved content can nest deeper, so it's
    // bounded and parsed again.
    if (revealStreamed(document)) ({ document } = parseHTML(boundNesting(document.toString())));
    // The page's own image, when it has one, serves the Article either way (and the fallback, Q6).
    const imageUrl = pageImage(document, url);
    const image = { ...pageWords(document), ...(imageUrl ? { imageUrl } : {}) };
    const failed: ParsedExtract = { _tag: 'Failed', ...image };
    if (paywalled(document)) return failed;
    const restore = setAsideFromReadability(document);
    const found = new Readability(document).parse();
    if (!found?.content || (found.textContent ?? '').trim().length < MIN_ARTICLE_TEXT) return failed;
    const { blocks, omitted } = htmlToBlocks(restore(found.content), url);
    if (!blocks.some((block) => block.type === 'paragraph')) return failed;
    return { _tag: 'Extracted', blocks, omitted, ...image };
  } catch {
    return { _tag: 'Failed' };
  }
}

/**
 * Reads an Article's page under the fetch policy (T18: https only, no private hosts, three
 * redirects, ten seconds, 2 MB) and extracts it. A page that can't be fetched fails with its
 * reason, typed; a page that's fetched but has no Article is a `Failed` outcome (FEE-110).
 */
export const fetchAndExtractEffect = Effect.fn('fetchAndExtract')(function* (link: string): Effect.fn.Return<ExtractOutcome, FetchError, FeedHttp> {
  const http = yield* FeedHttp;
  const response = yield* http.get(link);
  if (response._tag === 'NotModified') return { _tag: 'Failed' };
  const outcome = extractFromPage(response.body, response.url);
  // A Vimeo video's thumbnail and a VideoPress video's file, asked of them (FEE-150, FEED-222).
  const { blocks, omitted } = outcome._tag === 'Extracted' ? yield* withVideos(outcome) : { blocks: [], omitted: [] };
  // Its images' sizes, and the page's own image's, so they keep their own shape (FEE-166).
  const [sized] = yield* withImageSizes([{ blocks, ...(outcome.imageUrl ? { imageUrl: outcome.imageUrl } : {}) }]);
  const image = sized.imageSize ? { imageSize: sized.imageSize } : {};
  return outcome._tag === 'Extracted' ? { ...outcome, blocks: sized.blocks, omitted, ...image } : { ...outcome, ...image };
});
