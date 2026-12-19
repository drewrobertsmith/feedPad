import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { ConvexFeeds } from '@/feeds/convex-feeds';
import { useAddFeed, useNewAddress } from '@/feeds/feeds-data';

/**
 * The fake backend: `feeds.add` answers from `mockAnswers` by URL, else adds; `feeds.preview` answers from
 * `mockPreviews`, else previews `PREVIEW`; any other function used is recorded.
 */
const mockLinks: { fn: string; links: string[] }[] = [];
const mockAdded: string[] = [];
const mockLooked: string[] = [];
/** The Feed each preview was for, when it was for a new address (FEED-211). */
const mockLookedFor: (string | undefined)[] = [];
const mockOtherCalls: string[] = [];
let mockAnswers: Record<string, unknown> = {};
let mockPreviews: Record<string, unknown> = {};
const PREVIEW = {
  feedUrl: 'https://www.theverge.com/rss/index.xml',
  title: 'The Verge',
  siteUrl: 'https://www.theverge.com',
  articles: [{ title: 'A headline', publishedAt: 1 }],
};

jest.mock('convex/react', () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  // Any query or other action the hook so much as sets up is recorded: Add a Feed needs only `feeds.add`.
  useQuery: (query: unknown) => {
    mockOtherCalls.push(String(query));
    return undefined;
  },
  useMutation: () => Object.assign(async () => null, { withOptimisticUpdate: () => async () => null }),
  useAction: (fn: unknown) => {
    if (String(fn) === 'feeds:preview') {
      return async ({ url, id, links }: { url: string; id?: string; links?: string[] }) => {
        mockLooked.push(url);
        mockLookedFor.push(id);
        if (links) mockLinks.push({ fn: 'preview', links });
        // A miss rejects: the call itself failed (no connection).
        if (mockPreviews[url] === 'throw') throw new Error('offline');
        return mockPreviews[url] ?? { ok: true, preview: PREVIEW };
      };
    }
    if (String(fn) !== 'feeds:add') {
      mockOtherCalls.push(String(fn));
      return async () => null;
    }
    return async ({ url, links }: { url: string; links?: string[] }) => {
      mockAdded.push(url);
      if (links) mockLinks.push({ fn: 'add', links });
      return mockAnswers[url] ?? { ok: true, feedId: 'feed-new' };
    };
  },
}));
jest.mock('../../../convex/_generated/api', () => ({
  api: new Proxy({}, { get: (_, module: string) => new Proxy({}, { get: (__, fn: string) => ({ name: fn, toString: () => `${module}:${fn}` }) }) }),
}));
jest.mock('@/auth/auth-context', () => ({ useAuth: () => ({ deletion: 'idle' }) }));

const wrapper = ({ children }: { children: ReactNode }) => <ConvexFeeds>{children}</ConvexFeeds>;

beforeEach(() => {
  mockLinks.length = 0;
  mockAdded.length = 0;
  mockLooked.length = 0;
  mockLookedFor.length = 0;
  mockOtherCalls.length = 0;
  mockAnswers = {};
  mockPreviews = {};
});

test.each(['the verge', ' theverge ', 'bits about money'])(
  'text that isn’t an address (“%s”) is the invalid-address error, and nothing reaches the server (FEE-96)',
  async (typed) => {
    const { result } = await renderHook(() => useAddFeed(), { wrapper });
    await act(async () => {
      expect(await result.current.add(typed)).toEqual({ kind: 'stay' });
    });
    expect(result.current.view).toEqual({ status: 'error', reason: 'invalid-url' });
    expect(mockAdded).toEqual([]);
    expect(mockOtherCalls).toEqual([]);
  },
);

test('an address with one feed is added, naming the new Feed so its chip can open (FEE-45)', async () => {
  const { result } = await renderHook(() => useAddFeed(), { wrapper });
  await act(async () => {
    expect(await result.current.add('theverge.com')).toEqual({ kind: 'added', feedId: 'feed-new' });
  });
  expect(mockAdded).toEqual(['theverge.com']);
  expect(result.current.view).toEqual({ status: 'idle' });
});

test('an address with several feeds offers the choice (T21)', async () => {
  const choices = [
    { url: 'https://www.bitsaboutmoney.com/archive/rss/', title: 'Bits about Money' },
    { url: 'https://www.bitsaboutmoney.com/podcast/rss/', title: 'Complex Systems' },
  ];
  mockAnswers = { 'bitsaboutmoney.com': { ok: false, reason: 'choose', choices } };
  const { result } = await renderHook(() => useAddFeed(), { wrapper });
  await act(async () => {
    expect(await result.current.add('bitsaboutmoney.com')).toEqual({ kind: 'stay' });
  });
  expect(result.current.view).toEqual({ status: 'choose', choices });
});

test('an address already followed names that Feed (T22)', async () => {
  mockAnswers = { 'theverge.com': { ok: false, reason: 'already-added', title: 'The Verge', feedId: 'f1' } };
  const { result } = await renderHook(() => useAddFeed(), { wrapper });
  await act(async () => {
    expect(await result.current.add('theverge.com')).toEqual({ kind: 'already', title: 'The Verge', feedId: 'f1' });
  });
});

test('the app never calls the catalog’s search, guessing or remembering (FEE-96)', async () => {
  const { result } = await renderHook(() => useAddFeed(), { wrapper });
  await act(async () => {
    await result.current.add('theverge.com');
  });
  expect(mockOtherCalls).toEqual([]);
});

describe('previewing before adding (FEED-208)', () => {
  test('an address previews the Feed found, adding nothing, and Add then adds the feed it found', async () => {
    const { result } = await renderHook(() => useAddFeed(), { wrapper });
    await act(async () => {
      expect(await result.current.look!(' theverge.com ')).toEqual({ kind: 'stay' });
    });
    expect(mockLooked).toEqual(['theverge.com']);
    expect(mockAdded).toEqual([]);
    expect(result.current.view).toEqual({ status: 'preview', typed: 'theverge.com', preview: PREVIEW });
    await act(async () => {
      expect(await result.current.add(PREVIEW.feedUrl)).toEqual({ kind: 'added', feedId: 'feed-new' });
    });
    expect(mockAdded).toEqual([PREVIEW.feedUrl]);
  });

  test('looking shows while the preview is on its way', async () => {
    let answer: (value: unknown) => void = () => {};
    mockPreviews = { 'theverge.com': new Promise((resolve) => (answer = resolve)) };
    const { result } = await renderHook(() => useAddFeed(), { wrapper });
    let looking: Promise<unknown> = Promise.resolve();
    await act(async () => {
      looking = result.current.look!('theverge.com');
    });
    expect(result.current.view).toEqual({ status: 'looking' });
    await act(async () => {
      answer({ ok: true, preview: PREVIEW });
      await looking;
    });
    expect(result.current.view).toMatchObject({ status: 'preview' });
  });

  test.each(['the verge', 'bits about money'])('text that isn’t an address (“%s”) is refused, and nothing is sent', async (typed) => {
    const { result } = await renderHook(() => useAddFeed(), { wrapper });
    await act(async () => {
      expect(await result.current.look!(typed)).toEqual({ kind: 'stay' });
    });
    expect(result.current.view).toEqual({ status: 'error', reason: 'invalid-url' });
    expect(mockLooked).toEqual([]);
  });

  test('a Feed already followed names it, before any preview (T22)', async () => {
    mockPreviews = { 'theverge.com': { ok: false, reason: 'already-added', title: 'The Verge', feedId: 'f1' } };
    const { result } = await renderHook(() => useAddFeed(), { wrapper });
    await act(async () => {
      expect(await result.current.look!('theverge.com')).toEqual({ kind: 'already', title: 'The Verge', feedId: 'f1' });
    });
    expect(result.current.view).toEqual({ status: 'idle' });
  });

  test('several feeds offer the choice, and a miss is its error', async () => {
    const choices = [{ url: 'https://example.com/a.xml', title: 'A' }];
    mockPreviews = { 'example.com': { ok: false, reason: 'choose', choices }, 'nothing.example': { ok: false, reason: 'no-feed-found' } };
    const { result } = await renderHook(() => useAddFeed(), { wrapper });
    await act(async () => void (await result.current.look!('example.com')));
    expect(result.current.view).toEqual({ status: 'choose', choices });
    await act(async () => void (await result.current.look!('nothing.example')));
    expect(result.current.view).toEqual({ status: 'error', reason: 'no-feed-found' });
  });

  test('a call that fails is unreachable', async () => {
    mockPreviews = { 'theverge.com': 'throw' };
    const { result } = await renderHook(() => useAddFeed(), { wrapper });
    await act(async () => void (await result.current.look!('theverge.com')));
    expect(result.current.view).toEqual({ status: 'error', reason: 'unreachable' });
  });
});

describe('New address previews first (FEED-211)', () => {
  test('an address previews the feed there for this Feed, moving nothing', async () => {
    const { result } = await renderHook(() => useNewAddress('f1'), { wrapper });
    await act(async () => {
      expect(await result.current.look!(' theverge.com ')).toEqual({ kind: 'stay' });
    });
    expect(mockLooked).toEqual(['theverge.com']);
    expect(mockLookedFor).toEqual(['f1']);
    expect(result.current.view).toEqual({ status: 'preview', typed: 'theverge.com', preview: PREVIEW });
  });

  test('a Feed that is no longer the User’s can’t be reached at any address', async () => {
    mockPreviews = { 'theverge.com': { ok: false, reason: 'not-found' } };
    const { result } = await renderHook(() => useNewAddress('gone'), { wrapper });
    await act(async () => {
      await result.current.look!('theverge.com');
    });
    expect(result.current.view).toEqual({ status: 'error', reason: 'unreachable' });
  });
});

describe("a site's several feeds (FEED-210)", () => {
  const CHOICES = [
    { url: 'https://www.theverge.com/rss/index.xml', title: 'The Verge' },
    { url: 'https://www.theverge.com/rss/reviews/index.xml', title: 'The Verge – Reviews' },
  ];
  const REVIEWS = { ...PREVIEW, feedUrl: CHOICES[1].url, title: 'The Verge – Reviews' };
  const site = { choices: CHOICES, chosen: CHOICES[0].url };
  /** Looks the site up: its first feed's preview, with the site's feeds. */
  const lookUpSite = async () => {
    mockPreviews = { ...mockPreviews, 'theverge.com': { ok: true, preview: PREVIEW, site } };
    const hook = await renderHook(() => useAddFeed(), { wrapper });
    await act(async () => void (await hook.result.current.look!('theverge.com')));
    return hook;
  };

  test("looking a site up shows its first feed's preview, with the site's feeds and which it is", async () => {
    const { result } = await lookUpSite();
    expect(result.current.view).toEqual({ status: 'preview', typed: 'theverge.com', preview: PREVIEW, site });
  });

  test("picking another of the site's feeds previews it in place, keeping what was typed and the site's feeds", async () => {
    let answer: (value: unknown) => void = () => {};
    mockPreviews = { [CHOICES[1].url]: new Promise((resolve) => (answer = resolve)) };
    const { result } = await lookUpSite();
    let picking: Promise<unknown> = Promise.resolve();
    await act(async () => {
      picking = result.current.pick!(CHOICES[1].url);
    });
    // On its way: the current preview stays, and says which feed is coming.
    expect(result.current.view).toEqual({ status: 'preview', typed: 'theverge.com', preview: PREVIEW, site: { ...site, picking: CHOICES[1].url } });
    await act(async () => {
      answer({ ok: true, preview: REVIEWS });
      expect(await picking).toEqual({ kind: 'stay' });
    });
    expect(mockLooked).toEqual(['theverge.com', CHOICES[1].url]);
    expect(result.current.view).toEqual({ status: 'preview', typed: 'theverge.com', preview: REVIEWS, site: { ...site, chosen: CHOICES[1].url } });
    expect(mockAdded).toEqual([]);
  });

  test('a picked feed already followed names it, as looking does (T22)', async () => {
    mockPreviews = { [CHOICES[1].url]: { ok: false, reason: 'already-added', title: 'The Verge – Reviews', feedId: 'f2' } };
    const { result } = await lookUpSite();
    await act(async () => {
      expect(await result.current.pick!(CHOICES[1].url)).toEqual({ kind: 'already', title: 'The Verge – Reviews', feedId: 'f2' });
    });
  });

  test.each([
    ['answers a miss', { ok: false, reason: 'not-a-feed' }, 'not-a-feed'],
    ['fails', 'throw', 'unreachable'],
  ] as const)('a pick that %s keeps the preview shown, and says why', async (_, answer, reason) => {
    mockPreviews = { [CHOICES[1].url]: answer };
    const { result } = await lookUpSite();
    await act(async () => void (await result.current.pick!(CHOICES[1].url)));
    expect(result.current.view).toEqual({ status: 'preview', typed: 'theverge.com', preview: PREVIEW, site: { ...site, failed: reason } });
  });
});

describe("a page with no feed, followed by its links (FEED-228)", () => {
  const PAGE = 'www.theinfatuation.com/chicago';
  const GROUPS = [{ shape: '/chicago/reviews/*', name: 'Reviews', count: 5, samples: ['Black Briar'] }];

  test("looking it up shows its groups for what was typed; choosing previews by them, and Add sends them", async () => {
    mockPreviews[PAGE] = { ok: false, reason: 'choose-links', groups: GROUPS };
    const { result } = await renderHook(() => useAddFeed(), { wrapper });
    await act(async () => {
      await result.current.look!(` ${PAGE} `);
    });
    expect(result.current.view).toEqual({ status: 'choose-links', typed: PAGE, groups: GROUPS });
    delete mockPreviews[PAGE];
    await act(async () => {
      await result.current.look!(PAGE, ['/chicago/reviews/*']);
    });
    expect(result.current.view).toEqual({ status: 'preview', typed: PAGE, preview: PREVIEW, links: ['/chicago/reviews/*'] });
    await act(async () => {
      await result.current.add(PREVIEW.feedUrl, ['/chicago/reviews/*']);
    });
    expect(mockLinks).toEqual([
      { fn: 'preview', links: ['/chicago/reviews/*'] },
      { fn: 'add', links: ['/chicago/reviews/*'] },
    ]);
  });
});
