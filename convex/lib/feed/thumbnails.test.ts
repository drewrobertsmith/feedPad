import { Effect, Layer } from 'effect';
import { describe, expect, test, vi } from 'vitest';

import type { Block } from './blocks';
import { FeedHttp } from './http';
import { MAX_THUMBNAILS, withVideoThumbnails } from './thumbnails';

const VIMEO: Block = { type: 'video', kind: 'vimeo', id: '1243971093' };
const THUMB = 'https://i.vimeocdn.com/video/2091235896-d_640?region=us';

/** `withVideoThumbnails` on a fake network: `answer` gives Vimeo's reply for each address asked. */
function run(blocks: Block[], answer: (url: string) => Response | Promise<Response>) {
  const fetch = vi.fn(async (url: string) => answer(url));
  const layer = Layer.succeed(FeedHttp, FeedHttp.make(fetch as unknown as typeof globalThis.fetch));
  return { fetch, result: Effect.runPromise(withVideoThumbnails(blocks).pipe(Effect.provide(layer))) };
}

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

describe("a Vimeo video gets its thumbnail from Vimeo, once, when it's stored (FEE-150)", () => {
  test("Vimeo's own thumbnail is kept, asked of its oEmbed address by the video's id", async () => {
    const { fetch, result } = run([VIMEO], () => json({ type: 'video', thumbnail_url: THUMB }));
    expect(await result).toEqual([{ ...VIMEO, thumbnail: THUMB }]);
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      'https://vimeo.com/api/oembed.json?url=https%3A%2F%2Fvimeo.com%2F1243971093',
    ]);
  });

  test('other blocks are left alone, and nothing is asked when there is no Vimeo video', async () => {
    const blocks: Block[] = [{ type: 'paragraph', spans: [{ text: 'a' }] }, { type: 'video', kind: 'youtube', id: 'tfOgKEYbdV8', thumbnail: 'https://i.ytimg.com/vi/tfOgKEYbdV8/hqdefault.jpg' }];
    const { fetch, result } = run(blocks, () => json({}));
    expect(await result).toEqual(blocks);
    expect(fetch).not.toHaveBeenCalled();
  });

  test.each([
    ['Vimeo fails', () => new Response('no', { status: 404 })],
    ['the reply is not JSON', () => new Response('<html>')],
    ['the reply has no thumbnail', () => json({ type: 'video' })],
    ['the thumbnail is on another host', () => json({ thumbnail_url: 'https://evil.example/x.jpg' })],
    ['the thumbnail is not https', () => json({ thumbnail_url: 'http://i.vimeocdn.com/video/1.jpg' })],
    ['the thumbnail is a look-alike host', () => json({ thumbnail_url: 'https://i.vimeocdn.com.evil.example/x.jpg' })],
    ['the thumbnail address is huge', () => json({ thumbnail_url: `https://i.vimeocdn.com/${'x'.repeat(5000)}` })],
  ])('when %s, the video keeps no thumbnail and is still stored', async (_, answer) => {
    const { result } = run([VIMEO], answer);
    expect(await result).toEqual([VIMEO]);
  });

  test(`at most ${MAX_THUMBNAILS} are asked for at once`, async () => {
    const many: Block[] = Array.from({ length: MAX_THUMBNAILS + 3 }, (_, i) => ({ type: 'video', kind: 'vimeo', id: String(1000 + i) }));
    const { fetch, result } = run(many, () => json({ thumbnail_url: THUMB }));
    const out = await result;
    expect(fetch).toHaveBeenCalledTimes(MAX_THUMBNAILS);
    expect(out.filter((block) => block.type === 'video' && block.kind === 'vimeo' && block.thumbnail)).toHaveLength(MAX_THUMBNAILS);
  });
});
