import { Effect, Layer } from 'effect';
import { describe, expect, test, vi } from 'vitest';

import type { Block, ParsedBlock } from './blocks';
import { FeedHttp } from './http';
import { MAX_THUMBNAILS, withVideos } from './thumbnails';

const VIMEO: Block = { type: 'video', kind: 'vimeo', id: '1243971093' };
const THUMB = 'https://i.vimeocdn.com/video/2091235896-d_640?region=us';

/** `withVideos` on a fake network: `answer` gives the provider's reply for each address asked. */
function runContent(blocks: ParsedBlock[], answer: (url: string) => Response | Promise<Response>, limit?: number) {
  const fetch = vi.fn(async (url: string) => answer(url));
  const layer = Layer.succeed(FeedHttp, FeedHttp.make(fetch as unknown as typeof globalThis.fetch));
  return { fetch, content: Effect.runPromise(withVideos({ blocks, omitted: [] }, limit).pipe(Effect.provide(layer))) };
}

function run(blocks: ParsedBlock[], answer: (url: string) => Response | Promise<Response>) {
  const { fetch, content } = runContent(blocks, answer);
  return { fetch, result: content.then(({ blocks }) => blocks) };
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

describe('a VideoPress video is looked up when it is stored, and plays as a video file (FEED-222)', () => {
  const PENDING: ParsedBlock = { type: 'video', kind: 'videopress', id: '4cLTLvfD' };
  const FILES = 'https://videos.files.wordpress.com/4cLTLvfD';
  const REPLY = {
    guid: '4cLTLvfD',
    width: 1920,
    height: 1080,
    is_private: false,
    poster: `${FILES}/demo_mp4_hd_1080p_compat.original.jpg`,
    original: `${FILES}/demo.mp4`,
    files: { hd: { mp4: 'demo_mp4_hd.mp4' }, dvd: { mp4: 'demo_mp4_dvd.mp4' }, std: { mp4: 'demo_mp4_std.mp4' } },
  };
  const VIDEO: Block = { type: 'video', kind: 'file', src: `${FILES}/demo_mp4_hd.mp4`, width: 1920, height: 1080, poster: REPLY.poster };

  test("its HD file, shape and poster come from WordPress's public video address, asked by its id", async () => {
    const { fetch, content } = runContent([PENDING], () => json(REPLY));
    expect(await content).toEqual({ blocks: [VIDEO], omitted: [] });
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual(['https://public-api.wordpress.com/rest/v1.1/videos/4cLTLvfD']);
  });

  test('without an HD file, the next smaller one plays', async () => {
    const { result } = run([PENDING], () => json({ ...REPLY, files: { dvd: { mp4: 'demo_mp4_dvd.mp4' } } }));
    expect(await result).toEqual([{ ...VIDEO, src: `${FILES}/demo_mp4_dvd.mp4` }]);
  });

  test('a poster from anywhere else is dropped; the video still plays', async () => {
    const { result } = run([PENDING], () => json({ ...REPLY, poster: 'https://evil.example/x.jpg' }));
    expect(await result).toEqual([{ type: 'video', kind: 'file', src: VIDEO.type === 'video' && VIDEO.kind === 'file' ? VIDEO.src : '', width: 1920, height: 1080 }]);
  });

  test.each([
    ['WordPress fails', () => new Response('no', { status: 404 })],
    ['the reply is not JSON', () => new Response('<html>')],
    ['the video is private', () => json({ ...REPLY, is_private: true })],
    ['the reply has no file', () => json({ ...REPLY, files: {} })],
    ['the file name climbs out of its folder', () => json({ ...REPLY, files: { hd: { mp4: '../../other/x.mp4' } } })],
    ['the file name is an address of its own', () => json({ ...REPLY, files: { hd: { mp4: 'https://evil.example/x.mp4' } } })],
    ['the file name is huge', () => json({ ...REPLY, files: { hd: { mp4: `${'x'.repeat(5000)}.mp4` } } })],
  ])('when %s, the video is left out, as before', async (_, answer) => {
    const { content } = runContent([{ type: 'paragraph', spans: [{ text: 'a' }] }, PENDING], answer);
    expect(await content).toEqual({ blocks: [{ type: 'paragraph', spans: [{ text: 'a' }] }, { type: 'omitted', kind: 'embed' }], omitted: ['embed'] });
  });

  test(`VideoPress and Vimeo share the ${MAX_THUMBNAILS} asks; a VideoPress video past them is left out`, async () => {
    const blocks: ParsedBlock[] = [...Array.from({ length: MAX_THUMBNAILS }, (_, i): ParsedBlock => ({ type: 'video', kind: 'vimeo', id: String(1000 + i) })), PENDING];
    const { fetch, content } = runContent(blocks, () => json({ thumbnail_url: THUMB }));
    const out = await content;
    expect(fetch).toHaveBeenCalledTimes(MAX_THUMBNAILS);
    expect(out.blocks.at(-1)).toEqual({ type: 'omitted', kind: 'embed' });
    expect(out.omitted).toEqual(['embed']);
  });

  test('with no asks left, nothing is asked and a VideoPress video is left out', async () => {
    const { fetch, content } = runContent([PENDING], () => json(REPLY), 0);
    expect(await content).toEqual({ blocks: [{ type: 'omitted', kind: 'embed' }], omitted: ['embed'] });
    expect(fetch).not.toHaveBeenCalled();
  });
});
