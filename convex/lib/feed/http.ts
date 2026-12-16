import { Clock, Context, Duration, Effect, Layer, Result, Schedule, Schema } from 'effect';
import { Headers } from 'effect/http';

import { Blocked, InvalidUrl, NotFound, RateLimited, TooLarge, Timeout, Unreachable, type FetchError } from './errors';
import { USER_AGENT } from './userAgent';

/** The fetch policy (T18). */
export const MAX_REDIRECTS = 3;
export const MAX_BYTES = 2 * 1024 * 1024;
/** An image's header is read only this far: enough for its size, never its picture (FEE-166). */
export const MAX_HEADER = 16 * 1024;
const TIMEOUT_MS = 10_000;
/** An ETag or Last-Modified longer than this isn't kept or sent. */
export const MAX_VALIDATOR = 256;

/** What a Feed said about its version last time, sent back so it can answer "not modified" (T19). */
export type Validators = { etag?: string; lastModified?: string };

/** How long the feed said it stays fresh, from its `Cache-Control: max-age` (FEED-171). */
type Fresh = { maxAgeMs?: number };

/** `url` is the address finally read, after redirects; relative links on it resolve against it. */
export type FetchResult = ({ _tag: 'Fetched'; body: string; url: string } & Validators & Fresh) | ({ _tag: 'NotModified' } & Fresh);

/**
 * A `Cache-Control` header's max-age in milliseconds, or undefined without a valid one (FEED-171). Only `max-age`
 * counts: `no-cache` and `no-store` would ask for checks sooner, and feedPad's pace already decides that.
 */
export function maxAgeOf(cacheControl: string | null): number | undefined {
  for (const directive of (cacheControl ?? '').split(',')) {
    const [name, value = ''] = directive.split('=', 2);
    if (name.trim().toLowerCase() !== 'max-age') continue;
    const seconds = value.trim().replace(/^"(.*)"$/, '$1');
    return /^\d{1,10}$/.test(seconds) ? Number(seconds) * 1000 : undefined;
  }
  return undefined;
}

/** A validator worth keeping: short, printable, no control characters. */
function cleanValidator(value: string | null | undefined): string | undefined {
  if (!value || value.length > MAX_VALIDATOR || /[\u0000-\u001f\u007f]/.test(value)) return undefined;
  return value;
}

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal'];

/**
 * The URL to fetch, or null when the policy refuses it: `https:` only, on the default
 * port, with no credentials, and a host that is a domain name. IP addresses (in any
 * spelling) and local names are refused, so a Feed can't aim the server at itself.
 */
export function safeUrl(input: string, base?: string): URL | null {
  let url: URL;
  try {
    url = new URL(input.trim(), base);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) return null;
  // IPv6 literals keep their brackets; IPv4 in any form normalises to digits and dots.
  if (host.startsWith('[') || /^[\d.]+$/.test(host)) return null;
  // A domain name has a dot and a top-level label that isn't all digits.
  const labels = host.split('.');
  if (labels.length < 2 || /^\d+$/.test(labels.at(-1)!)) return null;
  return url;
}

const HEADERS = {
  accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.1',
  'user-agent': USER_AGENT,
};

/** The body as text in the encoding it declares, or null when it's over the cap (counted in bytes). */
async function readCapped(response: Response): Promise<string | null> {
  const bytes = await readCappedBytes(response);
  return bytes === null ? null : decode(bytes, response.headers.get('content-type'));
}

/** How far into a body its XML prolog or `<meta charset>` is looked for. */
const SNIFF_BYTES = 1024;

/**
 * `bytes` as text (FEED-169): a byte-order mark wins, then the Content-Type's charset, then an XML prolog's
 * `encoding`, then a `<meta charset>` or `http-equiv` one, else UTF-8. A label the runtime doesn't know is UTF-8.
 */
function decode(bytes: Uint8Array, contentType: string | null): string {
  // TextDecoder drops the mark when it matches the encoding.
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder().decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  let label = contentType?.match(/charset\s*=\s*["']?([^"';\s]+)/i)?.[1];
  if (!label) {
    const head = new TextDecoder('windows-1252').decode(bytes.subarray(0, SNIFF_BYTES));
    label = (head.match(/^\s*<\?xml[^>]*\sencoding\s*=\s*["']([^"']+)/i) ?? head.match(/<meta[^>]+charset\s*=\s*["']?([^"';\s/>]+)/i))?.[1];
    // Text read as ASCII to find its label can't be UTF-16, whatever it says (as browsers do with a meta).
    if (label && /^utf-16/i.test(label.trim())) label = undefined;
  }
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(label?.trim() || 'utf-8');
  } catch {
    decoder = new TextDecoder();
  }
  const text = decoder.decode(bytes);
  return decoder.encoding === 'windows-1252' ? text.replace(/[\u0080-\u009f]/g, (char) => WINDOWS_1252[char.charCodeAt(0) - 0x80]!) : text;
}

/**
 * Windows-1252's characters for bytes 0x80–0x9F. Some Node versions (24.4, which Convex's Node runtime may run)
 * decode it as ISO-8859-1, leaving control characters there; a correct decoder never does, so this changes nothing on it.
 */
const WINDOWS_1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';

/** The body as bytes, or null when it's over the cap (FEE-167). */
async function readCappedBytes(response: Response): Promise<Uint8Array | null> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BYTES) {
    await response.body?.cancel();
    return null;
  }
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** The body's first `MAX_HEADER` bytes, or all of a shorter one; the rest is never read (FEE-166). */
async function readHeader(response: Response): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const out = new Uint8Array(MAX_HEADER);
  let size = 0;
  while (size < MAX_HEADER) {
    const { done, value } = await reader.read();
    if (done) break;
    const take = Math.min(value.byteLength, MAX_HEADER - size);
    out.set(value.subarray(0, take), size);
    size += take;
  }
  await reader.cancel();
  return out.slice(0, size);
}

/** What asking for an image's header sends: the first `MAX_HEADER` bytes, of an image. */
const HEADER_HEADERS = { accept: 'image/*', range: `bytes=0-${MAX_HEADER - 1}`, 'user-agent': USER_AGENT };
/** What asking for a whole image sends (FEE-167). */
const IMAGE_HEADERS = { accept: 'image/*', 'user-agent': USER_AGENT };

type Fetch = typeof globalThis.fetch;

/**
 * A failure that's likely gone a moment later: the connection failed, or the server said it's
 * briefly busy. Retried, then reported as `Unreachable`; it never leaves this module (FEE-111).
 * `limited`: the server said "slow down" (429 or 503), reported as `RateLimited` with its Retry-After (FEED-171).
 */
class Blip extends Schema.TaggedError<Blip>()('Blip', {
  limited: Schema.optionalKey(Schema.Boolean),
  retryAfterMs: Schema.optionalKey(Schema.Number),
}) {}

/** Answers that mean "try again shortly". Any other error status is lasting. */
const BUSY = new Set([429, 502, 503, 504]);
/** Busy answers that mean "slow down": the site is limiting feedPad, not broken (FEED-171). */
const LIMITED = new Set([429, 503]);

/** What a blip that outlasted the retries is: rate-limited when the last try was told to slow down (FEED-171). */
function outlasted(blip: Blip): Unreachable | RateLimited {
  if (!blip.limited) return new Unreachable();
  return blip.retryAfterMs === undefined ? new RateLimited() : new RateLimited({ retryAfterMs: blip.retryAfterMs });
}

/** How long a Retry-After header asks to wait from `now`, or undefined without a valid one (FEED-171). */
function retryAfterMsOf(header: string | null, now: number): number | undefined {
  if (header === null) return undefined;
  const parsed = Headers.parseRetryAfter(header);
  return Result.isSuccess(parsed) ? Duration.toMillis(Headers.retryAfterDelay(parsed.success, now)) : undefined;
}

/**
 * The retry policy for blips (FEE-111): up to two more tries, about 500 ms then 1 s apart,
 * each wait spread by 0.8–1.2× so Feeds on one host don't retry in lockstep. A server's
 * Retry-After is ignored: it doesn't get to choose how long a fetch waits. All of it fits
 * inside the fetch's 10 seconds (T18).
 */
const RETRY = Schedule.exponential('500 millis').pipe(
  Schedule.jittered,
  Schedule.upTo({ times: 2 }),
  // One line per retry, carrying the caller's fields (a Feed's id), never the URL (FEE-113).
  Schedule.tap(() => Effect.logWarning('network blip, retrying')),
);

/** The one way feedPad's server reaches the network (T18). */
export class FeedHttp extends Context.Service<
  FeedHttp,
  {
    /**
     * Fetches `url` under the policy. With `validators`, an unchanged Feed answers
     * `NotModified`; otherwise the body comes back as text with the Feed's new validators.
     */
    get(url: string, validators?: Validators): Effect.Effect<FetchResult, FetchError>;
    /** An image's first `MAX_HEADER` bytes, or fewer, under the same policy (FEE-166). */
    head(url: string): Effect.Effect<Uint8Array, FetchError>;
    /** A whole image as bytes, at most `MAX_BYTES`, under the same policy (FEE-167). */
    image(url: string): Effect.Effect<Uint8Array, FetchError>;
  }
>()('feedpad/feed/FeedHttp') {
  static make(fetch: Fetch, options: { timeoutMs?: number } = {}): FeedHttp['Service'] {
    const once = (url: URL, headers: Record<string, string>) =>
      Effect.tryPromise({
        try: (signal) => fetch(url.href, { redirect: 'manual', headers, signal }),
        catch: () => new Blip(),
      });

    /**
     * Asks for `input`, following up to `MAX_REDIRECTS` redirects, each re-checked, and answers the final response,
     * a 304 included. Busy answers are blips; a refusal is `Blocked`. The body isn't read here.
     */
    const follow = Effect.fnUntraced(function* (input: string, headers: Record<string, string>): Effect.fn.Return<{ response: Response; url: URL }, FetchError | Blip> {
      let url = safeUrl(input);
      if (!url) return yield* new InvalidUrl();
      for (let hop = 0; ; hop++) {
        const response = yield* once(url, headers);
        if (response.status >= 300 && response.status < 400 && response.status !== 304) {
          if (hop >= MAX_REDIRECTS) return yield* new Unreachable();
          const next = safeUrl(response.headers.get('location') ?? '', url.href);
          if (!next) return yield* new InvalidUrl();
          url = next;
          continue;
        }
        if (BUSY.has(response.status)) {
          yield* Effect.promise(async () => response.body?.cancel());
          if (!LIMITED.has(response.status)) return yield* new Blip();
          const retryAfterMs = retryAfterMsOf(response.headers.get('retry-after'), yield* Clock.currentTimeMillis);
          return yield* new Blip(retryAfterMs === undefined ? { limited: true } : { limited: true, retryAfterMs });
        }
        if (response.status === 401 || response.status === 403) return yield* new Blocked();
        return { response, url };
      }
    });

    const attempt = Effect.fnUntraced(function* (input: string, validators: Validators = {}): Effect.fn.Return<FetchResult, FetchError | Blip> {
      const etag = cleanValidator(validators.etag);
      const lastModified = cleanValidator(validators.lastModified);
      const headers: Record<string, string> = { ...HEADERS };
      if (etag) headers['if-none-match'] = etag;
      if (lastModified) headers['if-modified-since'] = lastModified;
      const { response, url } = yield* follow(input, headers);
      if (response.status === 304) {
        // Only meaningful as an answer to our validators.
        if (!etag && !lastModified) return yield* new Unreachable();
        const maxAgeMs = maxAgeOf(response.headers.get('cache-control'));
        return maxAgeMs === undefined ? ({ _tag: 'NotModified' } as const) : ({ _tag: 'NotModified', maxAgeMs } as const);
      }
      if (!response.ok) {
        yield* Effect.promise(async () => response.body?.cancel());
        return yield* response.status === 404 || response.status === 410 ? new NotFound() : new Unreachable();
      }
      const body = yield* Effect.tryPromise({ try: () => readCapped(response), catch: () => new Blip() });
      if (body === null) return yield* new TooLarge();
      const result: FetchResult = { _tag: 'Fetched', body, url: url.href };
      const newEtag = cleanValidator(response.headers.get('etag'));
      const newLastModified = cleanValidator(response.headers.get('last-modified'));
      if (newEtag) result.etag = newEtag;
      if (newLastModified) result.lastModified = newLastModified;
      const maxAgeMs = maxAgeOf(response.headers.get('cache-control'));
      if (maxAgeMs !== undefined) result.maxAgeMs = maxAgeMs;
      return result;
    });

    const attemptHead = Effect.fnUntraced(function* (input: string): Effect.fn.Return<Uint8Array, FetchError | Blip> {
      const { response } = yield* follow(input, HEADER_HEADERS);
      if (!response.ok) {
        yield* Effect.promise(async () => response.body?.cancel());
        return yield* new Unreachable();
      }
      return yield* Effect.tryPromise({ try: () => readHeader(response), catch: () => new Blip() });
    });

    const attemptImage = Effect.fnUntraced(function* (input: string): Effect.fn.Return<Uint8Array, FetchError | Blip> {
      const { response } = yield* follow(input, IMAGE_HEADERS);
      if (!response.ok) {
        yield* Effect.promise(async () => response.body?.cancel());
        return yield* new Unreachable();
      }
      const bytes = yield* Effect.tryPromise({ try: () => readCappedBytes(response), catch: () => new Blip() });
      if (bytes === null) return yield* new TooLarge();
      return bytes;
    });

    /**
     * The policy every request keeps: blips retried, then unreachable, all within the time limit (T18, FEE-111).
     * Retry-After never stretches those retries; when the last try was told to slow down, it's `RateLimited` (FEED-171).
     */
    const policed = <A>(request: Effect.Effect<A, FetchError | Blip>): Effect.Effect<A, FetchError> =>
      request.pipe(
        Effect.retry({ schedule: RETRY, while: (error) => error._tag === 'Blip' }),
        Effect.catchTag('Blip', (blip) => Effect.fail(outlasted(blip))),
        Effect.timeoutOrElse({
          duration: options.timeoutMs ?? TIMEOUT_MS,
          orElse: () => Effect.fail(new Timeout()),
        }),
      );

    return FeedHttp.of({
      get: (url, validators) => policed(attempt(url, validators)),
      head: (url) => policed(attemptHead(url)),
      image: (url) => policed(attemptImage(url)),
    });
  }

  /** The live network: the runtime's `fetch`. */
  // eslint-disable-next-line no-restricted-globals -- the one place the server calls the runtime's fetch (T44).
  static readonly layer = Layer.sync(FeedHttp, () => FeedHttp.make((input, init) => fetch(input, init)));
}
