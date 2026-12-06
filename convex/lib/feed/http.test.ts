import { Effect, Exit } from 'effect';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import appConfig from '../../../app.json';
import { FeedHttp, MAX_BYTES, MAX_HEADER, MAX_REDIRECTS, MAX_VALIDATOR, type Validators } from './http';
import { USER_AGENT } from './userAgent';

type Fake = (url: string, init: RequestInit) => Promise<Response>;

/** Runs `get` against a fake network; never the real one. */
async function get(url: string, fake: Fake, timeoutMs = 1000, validators?: Validators) {
  const fetch = vi.fn(fake);
  const http = FeedHttp.make(fetch as unknown as typeof globalThis.fetch, { timeoutMs });
  const exit = await Effect.runPromiseExit(http.get(url, validators));
  return { exit, fetch, tag: Exit.isFailure(exit) ? exit.cause.toString().match(/(InvalidUrl|Unreachable|NotFound|RateLimited|Blocked|Timeout|TooLarge)/)?.[1] : 'ok' };
}

const ok = (body = '<rss/>', headers: Record<string, string> = {}) => async () => new Response(body, { status: 200, headers });
const redirect = (location: string) => new Response(null, { status: 301, headers: { location } });

describe('only safe addresses are fetched (T18)', () => {
  test.each([
    ['http', 'http://example.com/feed'],
    ['javascript', 'javascript:alert(1)'],
    ['file', 'file:///etc/passwd'],
    ['ftp', 'ftp://example.com/feed'],
    ['not a URL', 'not a url'],
    ['localhost', 'https://localhost/feed'],
    ['a .localhost name', 'https://app.localhost/feed'],
    ['a .local name', 'https://printer.local/feed'],
    ['a .internal name', 'https://metadata.google.internal/feed'],
    ['an IPv4 address', 'https://127.0.0.1/feed'],
    ['a private IPv4 address', 'https://10.0.0.1/feed'],
    ['the cloud metadata address', 'https://169.254.169.254/latest'],
    ['an IPv6 address', 'https://[::1]/feed'],
    ['a decimal IP', 'https://2130706433/feed'],
    ['a non-default port', 'https://example.com:8443/feed'],
    ['a username and password', 'https://user:pass@example.com/feed'],
  ])('refuses %s without fetching', async (_case, url) => {
    const { tag, fetch } = await get(url, ok());
    expect(tag).toBe('InvalidUrl');
    expect(fetch).not.toHaveBeenCalled();
  });

  test('a redirect to http is refused', async () => {
    const { tag } = await get('https://example.com/feed', async () => redirect('http://example.com/feed'));
    expect(tag).toBe('InvalidUrl');
  });

  test('a redirect to a private address is refused', async () => {
    const { tag, fetch } = await get('https://example.com/feed', async () => redirect('https://169.254.169.254/'));
    expect(tag).toBe('InvalidUrl');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test(`follows up to ${MAX_REDIRECTS} redirects, re-checking each, and gives up after`, async () => {
    let n = 0;
    const follow = await get('https://example.com/0', async (url) =>
      url.endsWith(`/${MAX_REDIRECTS}`) ? new Response('<rss/>') : redirect(`/` + ++n),
    );
    expect(follow.tag).toBe('ok');
    expect(follow.fetch).toHaveBeenCalledTimes(MAX_REDIRECTS + 1);
    for (const [, init] of follow.fetch.mock.calls) expect(init.redirect).toBe('manual');

    const loop = await get('https://example.com/feed', async () => redirect('https://example.com/feed'));
    expect(loop.tag).toBe('Unreachable');
  });
});

describe('responses are bounded', () => {
  test(`a declared body over ${MAX_BYTES} bytes is refused before reading`, async () => {
    const { tag } = await get('https://example.com/feed', ok('x', { 'content-length': String(MAX_BYTES + 1) }));
    expect(tag).toBe('TooLarge');
  });

  test('an undeclared body stops being read at the cap', async () => {
    const chunk = new Uint8Array(64 * 1024);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += chunk.length;
        controller.enqueue(chunk);
      },
    });
    const { tag } = await get('https://example.com/feed', async () => new Response(stream));
    expect(tag).toBe('TooLarge');
    // The stream may read ahead a chunk or two; it never runs on unbounded.
    expect(sent).toBeLessThanOrEqual(MAX_BYTES + 3 * chunk.length);
  });

  test('a server that never answers times out', async () => {
    const { tag } = await get('https://example.com/feed', () => new Promise(() => {}), 50);
    expect(tag).toBe('Timeout');
  });

  // A failed connection is retried first: see "a network blip is retried" below (FEE-111).
  test('an error status is unreachable', async () => {
    expect((await get('https://example.com/feed', async () => new Response('no', { status: 500 }))).tag).toBe('Unreachable');
  });

  // Told apart so a handle can be answered "not found" (FEED-181); a Feed still shows it as unreachable.
  test.each([[404], [410]])('a %i is not found', async (code) => {
    expect((await get('https://example.com/feed', async () => new Response('no', { status: code }))).tag).toBe('NotFound');
  });
});

test('returns the body as text, asking for feeds', async () => {
  const { exit, fetch } = await get('https://example.com/feed', ok('<rss version="2.0"/>'));
  expect(Exit.isSuccess(exit) && exit.value).toEqual({ _tag: 'Fetched', body: '<rss version="2.0"/>', url: 'https://example.com/feed' });
  const [, init] = fetch.mock.calls[0];
  expect(new Headers(init.headers).get('accept')).toContain('application/rss+xml');
});

describe('feedPad introduces itself to every site (FEED-170)', () => {
  test("the User-Agent names feedPad, the app's version and the page about it", () => {
    expect(USER_AGENT).toBe(`feedPad/${appConfig.expo.version} (+https://feedpad.app/bot)`);
  });

  const sent = (fetch: { mock: { calls: [string, RequestInit][] } }) => new Headers(fetch.mock.calls[0][1].headers).get('user-agent');

  test('on a feed', async () => {
    expect(sent((await get('https://example.com/feed', ok())).fetch)).toBe(USER_AGENT);
  });

  test('on every hop of a redirect', async () => {
    const fetch = vi.fn<Fake>(async (url) => (url.endsWith('/old') ? redirect('https://example.com/new') : new Response('<rss/>')));
    await Effect.runPromise(FeedHttp.make(fetch as unknown as typeof globalThis.fetch).get('https://example.com/old'));
    expect(fetch.mock.calls.map(([, init]) => new Headers(init.headers).get('user-agent'))).toEqual([USER_AGENT, USER_AGENT]);
  });

  test("on an image and an image's header", async () => {
    const fetch = vi.fn<Fake>(async () => new Response(new Uint8Array([1])));
    const http = FeedHttp.make(fetch as unknown as typeof globalThis.fetch);
    await Effect.runPromise(http.image('https://img.example.com/a.png'));
    await Effect.runPromise(http.head('https://img.example.com/a.png'));
    expect(fetch.mock.calls.map(([, init]) => new Headers(init.headers).get('user-agent'))).toEqual([USER_AGENT, USER_AGENT]);
  });
});

test('a body that happens to read "too-large" is just a body', async () => {
  const { exit } = await get('https://example.com/feed', ok('too-large'));
  expect(Exit.isSuccess(exit) && exit.value).toEqual({ _tag: 'Fetched', body: 'too-large', url: 'https://example.com/feed' });
});

describe('conditional requests (T19)', () => {
  test("keeps the Feed's ETag and Last-Modified", async () => {
    const { exit } = await get(
      'https://example.com/feed',
      ok('<rss/>', { etag: '"abc"', 'last-modified': 'Sat, 21 Nov 2026 12:00:00 GMT' }),
    );
    expect(Exit.isSuccess(exit) && exit.value).toEqual({
      _tag: 'Fetched',
      body: '<rss/>',
      url: 'https://example.com/feed',
      etag: '"abc"',
      lastModified: 'Sat, 21 Nov 2026 12:00:00 GMT',
    });
  });

  test('sends them back, and a 304 means nothing changed', async () => {
    const { exit, fetch } = await get('https://example.com/feed', async () => new Response(null, { status: 304 }), 1000, {
      etag: '"abc"',
      lastModified: 'Sat, 21 Nov 2026 12:00:00 GMT',
    });
    expect(Exit.isSuccess(exit) && exit.value).toEqual({ _tag: 'NotModified' });
    const headers = new Headers(fetch.mock.calls[0][1].headers);
    expect(headers.get('if-none-match')).toBe('"abc"');
    expect(headers.get('if-modified-since')).toBe('Sat, 21 Nov 2026 12:00:00 GMT');
  });

  test(`a validator over ${MAX_VALIDATOR} characters, or with control characters, is never kept or sent`, async () => {
    const huge = `"${'x'.repeat(MAX_VALIDATOR)}"`;
    const kept = await get('https://example.com/feed', ok('<rss/>', { etag: huge }));
    expect(Exit.isSuccess(kept.exit) && kept.exit.value).toEqual({ _tag: 'Fetched', body: '<rss/>', url: 'https://example.com/feed' });

    const sent = await get('https://example.com/feed', ok(), 1000, { etag: '"a"\r\nX-Evil: 1', lastModified: huge });
    const headers = new Headers(sent.fetch.mock.calls[0][1].headers);
    expect(headers.get('if-none-match')).toBeNull();
    expect(headers.get('if-modified-since')).toBeNull();
  });

  test('a 304 to a request without validators is unreachable, not "nothing changed"', async () => {
    const { tag } = await get('https://example.com/feed', async () => new Response(null, { status: 304 }));
    expect(tag).toBe('Unreachable');
  });
});

test('reports the address it finally read, after redirects (T21)', async () => {
  const { exit } = await get('https://example.com/', async (url) =>
    url === 'https://example.com/' ? redirect('https://www.example.com/') : new Response('<html/>'),
  );
  expect(Exit.isSuccess(exit) && exit.value).toEqual({ _tag: 'Fetched', body: '<html/>', url: 'https://www.example.com/' });
});

describe('a network blip is retried inside the fetch limit (FEE-111, T18)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** `get` on a fake clock, run until it settles, with the policy's real 10-second limit. */
  async function settled(url: string, fake: Fake, validators?: Validators) {
    const calls: number[] = [];
    const pending = get(url, (u, init) => (calls.push(Date.now()), fake(u, init)), 10_000, validators);
    await vi.advanceTimersByTimeAsync(11_000);
    return { ...(await pending), calls };
  }

  const reject = async () => Promise.reject(new TypeError('connection reset'));
  const status = (code: number) => async () => new Response('busy', { status: code });
  /** Fails with `first` this many times, then serves a feed. */
  const blips = (times: number, first: Fake): Fake => {
    let n = 0;
    return (url, init) => (n++ < times ? first(url, init) : ok()());
  };
  const TRANSIENT: [string, Fake][] = [
    ['a failed connection', reject],
    ['429', status(429)],
    ['502', status(502)],
    ['503', status(503)],
    ['504', status(504)],
  ];

  test.each(TRANSIENT)('%s twice, then an answer, is fetched', async (_, first) => {
    const { tag, fetch } = await settled('https://example.com/feed', blips(2, first));
    expect(tag).toBe('ok');
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  test.each([
    ['a failed connection', 'Unreachable', reject],
    ['429', 'RateLimited', status(429)],
    ['502', 'Unreachable', status(502)],
    ['503', 'RateLimited', status(503)],
    ['504', 'Unreachable', status(504)],
  ] as const)('%s every time is tried three times, then %s', async (_, expected, always) => {
    const { tag, fetch } = await settled('https://example.com/feed', always);
    expect(tag).toBe(expected);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  test.each([
    [400, 'Unreachable'],
    // A refusal, told apart so the failure table can say so (FEE-162).
    [401, 'Blocked'],
    [403, 'Blocked'],
    [404, 'NotFound'],
    [410, 'NotFound'],
    [500, 'Unreachable'],
  ])('a %i is never retried', async (code, expected) => {
    const { tag, fetch } = await settled('https://example.com/feed', status(code));
    expect(tag).toBe(expected);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('an invalid address, a body over the cap, and too many redirects are never retried', async () => {
    expect((await settled('http://example.com/feed', ok())).fetch).not.toHaveBeenCalled();
    const big = await settled('https://example.com/feed', ok('x', { 'content-length': String(MAX_BYTES + 1) }));
    expect(big).toMatchObject({ tag: 'TooLarge' });
    expect(big.fetch).toHaveBeenCalledTimes(1);
    const loop = await settled('https://example.com/feed', async () => redirect('/again'));
    expect(loop.tag).toBe('Unreachable');
    expect(loop.fetch).toHaveBeenCalledTimes(MAX_REDIRECTS + 1);
  });

  test('a retry still refuses a redirect to a private address', async () => {
    const sneaky = await settled(
      'https://example.com/feed',
      (() => {
        let n = 0;
        return async () => (n++ === 0 ? new Response('busy', { status: 503 }) : redirect('https://169.254.169.254/'));
      })(),
    );
    expect(sneaky.tag).toBe('InvalidUrl');
    expect(sneaky.fetch).toHaveBeenCalledTimes(2);
  });

  test.each([
    ['shortest', 0, [400, 800]],
    ['longest', 0.999_999, [600, 1200]],
  ])('the waits grow from about 500 ms, spread between 0.8× and 1.2× (%s)', async (_, random, waits) => {
    vi.spyOn(Math, 'random').mockReturnValue(random);
    const { calls } = await settled('https://example.com/feed', status(503));
    expect(calls[1] - calls[0]).toBeCloseTo(waits[0], -0.5);
    expect(calls[2] - calls[1]).toBeCloseTo(waits[1], -0.5);
  });

  test('the whole fetch, retries and waits included, still times out at 10 seconds', async () => {
    const slowlyBusy = async () => {
      await new Promise((resolve) => setTimeout(resolve, 4_000));
      return new Response('busy', { status: 503 });
    };
    const { tag, calls } = await settled('https://example.com/feed', slowlyBusy);
    expect(tag).toBe('Timeout');
    expect(calls.at(-1)! - calls[0]).toBeLessThan(10_000);
  });

  test('a server that never answers is not retried: it times out once', async () => {
    const { tag, fetch } = await settled('https://example.com/feed', () => new Promise(() => {}));
    expect(tag).toBe('Timeout');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('every try sends the Feed\'s validators (T19)', async () => {
    const { fetch } = await settled('https://example.com/feed', blips(2, reject), { etag: '"v1"', lastModified: 'Sat, 21 Nov 2026 12:00:00 GMT' });
    expect(fetch).toHaveBeenCalledTimes(3);
    for (const [, init] of fetch.mock.calls) {
      expect(init.headers).toMatchObject({ 'if-none-match': '"v1"', 'if-modified-since': 'Sat, 21 Nov 2026 12:00:00 GMT' });
    }
  });
});

describe("an image's header is read as bytes, never more than 16 KB (FEE-166)", () => {
  /** A body of `chunks` chunks of 4 KB, counting how many were pulled from it. */
  function streamed(chunks: number) {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulled >= chunks) return controller.close();
        pulled++;
        controller.enqueue(new Uint8Array(4096).fill(pulled));
      },
    });
    return { body, pulled: () => pulled };
  }

  async function head(url: string, fake: Fake) {
    const fetch = vi.fn(fake);
    const http = FeedHttp.make(fetch as unknown as typeof globalThis.fetch, { timeoutMs: 1000 });
    return { exit: await Effect.runPromiseExit(http.head(url)), fetch };
  }

  test(`a long body stops being read at ${MAX_HEADER} bytes, and only those are kept`, async () => {
    const { body, pulled } = streamed(1000);
    const { exit } = await head('https://img.example.com/a.jpg', async () => new Response(body, { status: 200 }));
    if (!Exit.isSuccess(exit)) throw new Error('expected bytes');
    expect(exit.value.byteLength).toBe(MAX_HEADER);
    // Four 4 KB chunks make 16 KB; at most one more is pulled before reading stops.
    expect(pulled()).toBeLessThanOrEqual(MAX_HEADER / 4096 + 1);
  });

  test('a short body is kept whole, as bytes', async () => {
    const { exit } = await head('https://img.example.com/a.png', async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    expect(exit).toEqual(Exit.succeed(new Uint8Array([1, 2, 3])));
  });

  test('it asks for the first 16 KB only, and an image', async () => {
    const { fetch } = await head('https://img.example.com/a.png', async () => new Response(new Uint8Array([1]), { status: 206 }));
    const headers = fetch.mock.calls[0][1].headers as Record<string, string>;
    expect(headers.range).toBe(`bytes=0-${MAX_HEADER - 1}`);
    expect(headers.accept).toMatch(/^image\//);
  });

  test('it keeps the fetch policy: an unsafe address is never fetched, nor a redirect to one', async () => {
    expect((await head('https://127.0.0.1/a.png', ok())).fetch).not.toHaveBeenCalled();
    const { exit, fetch } = await head('https://img.example.com/a.png', async () => redirect('https://10.0.0.1/a.png'));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('an image is read whole as bytes, never past the cap (FEE-167)', () => {
  async function image(url: string, fake: Fake) {
    const fetch = vi.fn(fake);
    const http = FeedHttp.make(fetch as unknown as typeof globalThis.fetch, { timeoutMs: 1000 });
    const exit = await Effect.runPromiseExit(http.image(url));
    return { exit, fetch, tag: Exit.isFailure(exit) ? exit.cause.toString().match(/(InvalidUrl|Unreachable|NotFound|RateLimited|Blocked|Timeout|TooLarge)/)?.[1] : 'ok' };
  }

  test('a picture comes back as its bytes, asking for an image', async () => {
    const { exit, fetch } = await image('https://img.example.com/a.png', async () => new Response(new Uint8Array([1, 2, 3])));
    expect(exit).toEqual(Exit.succeed(new Uint8Array([1, 2, 3])));
    expect((fetch.mock.calls[0][1].headers as Record<string, string>).accept).toMatch(/^image\//);
  });

  test(`a declared body over ${MAX_BYTES} bytes is refused before reading`, async () => {
    const { tag } = await image('https://img.example.com/a.png', async () => new Response('x', { headers: { 'content-length': String(MAX_BYTES + 1) } }));
    expect(tag).toBe('TooLarge');
  });

  test('an undeclared body stops being read at the cap', async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(64 * 1024));
      },
    });
    const { tag } = await image('https://img.example.com/a.png', async () => new Response(body));
    expect(tag).toBe('TooLarge');
    // The stream reads a chunk ahead of the reader, so at most two past the cap are pulled.
    expect(pulled * 64 * 1024).toBeLessThanOrEqual(MAX_BYTES + 2 * 64 * 1024);
  });

  test('it keeps the fetch policy: an unsafe address is never fetched', async () => {
    const { fetch, tag } = await image('https://169.254.169.254/latest', async () => new Response(new Uint8Array([1])));
    expect(tag).toBe('InvalidUrl');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('a site that asks feedPad to wait says how long (FEED-171)', () => {
  const NOW = Date.UTC(2026, 11, 2, 12);
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The error `get` fails with, run until it settles. */
  async function failure(fake: Fake) {
    const http = FeedHttp.make(vi.fn(fake) as unknown as typeof globalThis.fetch, { timeoutMs: 10_000 });
    const pending = Effect.runPromise(Effect.flip(http.get('https://example.com/feed')));
    await vi.advanceTimersByTimeAsync(11_000);
    return pending;
  }
  const limited = (status: number, headers: Record<string, string> = {}) => async () => new Response('slow down', { status, headers });

  test('Retry-After in seconds', async () => {
    expect(await failure(limited(429, { 'retry-after': '7200' }))).toMatchObject({ _tag: 'RateLimited', retryAfterMs: 2 * 3_600_000 });
  });

  test('Retry-After as an HTTP date, from when the last try was answered', async () => {
    const error = await failure(limited(503, { 'retry-after': new Date(NOW + 3 * 3_600_000).toUTCString() }));
    expect(error._tag).toBe('RateLimited');
    // The retries inside the fetch took a moment of the wait.
    const waited = (error as { retryAfterMs?: number }).retryAfterMs!;
    expect(waited).toBeLessThanOrEqual(3 * 3_600_000);
    expect(waited).toBeGreaterThan(3 * 3_600_000 - 5_000);
  });

  test('a date already past asks for no wait', async () => {
    expect(await failure(limited(503, { 'retry-after': new Date(NOW - 3_600_000).toUTCString() }))).toMatchObject({ _tag: 'RateLimited', retryAfterMs: 0 });
  });

  test.each([['none', {}], ['one that is neither', { 'retry-after': 'soon' }], ['a negative one', { 'retry-after': '-5' }]])(
    'with %s, no wait is asked for',
    async (_, headers) => {
      const error = await failure(limited(429, headers));
      expect(error._tag).toBe('RateLimited');
      expect(error).not.toHaveProperty('retryAfterMs', expect.anything());
    },
  );

  test('only the last try answered rate-limited counts: a 502 after a 429 is unreachable', async () => {
    let n = 0;
    expect(await failure(async () => new Response('', { status: n++ < 2 ? 429 : 502, headers: { 'retry-after': '60' } }))).toMatchObject({ _tag: 'Unreachable' });
  });
});

describe("a feed's max-age is read (FEED-171)", () => {
  const fetched = async (headers: Record<string, string>, validators?: Validators, status = 200) => {
    const { exit } = await get('https://example.com/feed', async () => new Response(status === 304 ? null : '<rss/>', { status, headers }), 1000, validators);
    if (!Exit.isSuccess(exit)) throw new Error('expected an answer');
    return exit.value;
  };

  test.each([
    ['max-age=3600', 3_600_000],
    ['public, max-age=600', 600_000],
    ['Max-Age = 60, must-revalidate', 60_000],
    ['max-age="120"', 120_000],
  ])('%s', async (cacheControl, maxAgeMs) => {
    expect(await fetched({ 'cache-control': cacheControl })).toMatchObject({ _tag: 'Fetched', maxAgeMs });
  });

  test.each([['no-cache'], ['no-store'], ['s-maxage=3600'], ['max-age=soon'], ['max-age=-1']])('%s changes nothing', async (cacheControl) => {
    expect(await fetched({ 'cache-control': cacheControl })).not.toHaveProperty('maxAgeMs');
  });

  test('none changes nothing', async () => {
    expect(await fetched({})).not.toHaveProperty('maxAgeMs');
  });

  test('a "not modified" answer carries it too', async () => {
    expect(await fetched({ 'cache-control': 'max-age=3600' }, { etag: '"v1"' }, 304)).toEqual({ _tag: 'NotModified', maxAgeMs: 3_600_000 });
  });
});
