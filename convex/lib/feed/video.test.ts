import { describe, expect, test } from 'vitest';

import { htmlToBlocks, MAX_URL } from './blocks';

const BASE = 'https://www.404media.co/groove-thing-review/';
const MP4 = 'https://storage.ghost.io/c/0f/76/content/media/2026/11/sandstorm.mp4';

const only = (html: string) => {
  const { blocks, omitted } = htmlToBlocks(html, BASE);
  expect(blocks).toHaveLength(1);
  return { block: blocks[0]!, omitted };
};

describe('a video in an Article is kept, to be played in place (FEE-150)', () => {
  test('a video file keeps its https address and its shape, nothing else', () => {
    const { block, omitted } = only(`<video src="${MP4}" poster="data:image/gif;base64,R0lGOD" width="720" height="1280" playsinline preload="metadata" controls></video>`);
    expect(block).toEqual({ type: 'video', kind: 'file', src: MP4, width: 720, height: 1280 });
    expect(omitted).toEqual([]);
  });

  test("a video file given by its <source> is kept too", () => {
    expect(only(`<video controls><source src="${MP4}" type="video/mp4"></video>`).block).toEqual({ type: 'video', kind: 'file', src: MP4 });
  });

  test.each([
    ['https://www.youtube.com/embed/tfOgKEYbdV8?feature=oembed'],
    ['https://youtube.com/embed/tfOgKEYbdV8'],
    ['https://www.youtube-nocookie.com/embed/tfOgKEYbdV8?rel=0'],
  ])('a YouTube player (%s) keeps only its video id', (src) => {
    const { block, omitted } = only(`<iframe width="200" height="113" src="${src}" allow="autoplay; encrypted-media" allowfullscreen></iframe>`);
    expect(block).toEqual({ type: 'video', kind: 'youtube', id: 'tfOgKEYbdV8', thumbnail: 'https://i.ytimg.com/vi/tfOgKEYbdV8/hqdefault.jpg' });
    expect(omitted).toEqual([]);
  });

  test('a Vimeo player keeps only its video id', () => {
    const { block } = only('<iframe src="https://player.vimeo.com/video/1243971093?badge=0&amp;autopause=0&amp;app_id=58479" allow="autoplay; fullscreen"></iframe>');
    expect(block).toEqual({ type: 'video', kind: 'vimeo', id: '1243971093' });
  });

  test('a VideoPress player keeps only its video id, to be looked up when the Article is stored (FEED-222)', () => {
    const { block, omitted } = only('<iframe title="VideoPress Video Player" src="https://videopress.com/embed/4cLTLvfD?cover=1&amp;autoPlay=0&amp;hd=0" width="500" height="281"></iframe>');
    expect(block).toEqual({ type: 'video', kind: 'videopress', id: '4cLTLvfD' });
    expect(omitted).toEqual([]);
  });

  test("a TikTok player keeps only its video id (FEED-222)", () => {
    const { block, omitted } = only('<iframe height="578" width="325" src="https://www.tiktok.com/player/v1/7718494003909381389?embed_from=oembed&amp;music_info=1&amp;autoplay=1"></iframe>');
    expect(block).toEqual({ type: 'video', kind: 'tiktok', id: '7718494003909381389' });
    expect(omitted).toEqual([]);
  });

  test("a video in Ghost's cards (404 Media's pages) is kept too", () => {
    expect(only(`<figure class="kg-card kg-video-card"><div class="kg-video-container"><video src="${MP4}" width="720" height="1280"></video></div></figure>`).block).toMatchObject({ kind: 'file', src: MP4 });
    expect(only('<figure class="kg-card kg-embed-card"><iframe src="https://www.youtube.com/embed/ysEToJCBDzE?feature=oembed"></iframe></figure>').block).toEqual({ type: 'video', kind: 'youtube', id: 'ysEToJCBDzE', thumbnail: 'https://i.ytimg.com/vi/ysEToJCBDzE/hqdefault.jpg' });
  });

  test('a video inside a paragraph comes after its text, as an image there does', () => {
    const { blocks } = htmlToBlocks('<p>Watch: <iframe src="https://player.vimeo.com/video/1243971093"></iframe></p>', BASE);
    expect(blocks).toEqual([{ type: 'paragraph', spans: [{ text: 'Watch:' }] }, { type: 'video', kind: 'vimeo', id: '1243971093' }]);
  });

  test('a video sits in its place among the other blocks', () => {
    const { blocks } = htmlToBlocks(`<p>Before</p><iframe src="https://www.youtube.com/embed/tfOgKEYbdV8"></iframe><p>After</p>`, BASE);
    expect(blocks.map((block) => block.type)).toEqual(['paragraph', 'video', 'paragraph']);
  });
});

describe("a video that isn't one feedPad can play stays left out (FEE-150, Q8)", () => {
  test.each([
    ['a video file over http', `<video src="http://storage.ghost.io/a.mp4"></video>`, 'video'],
    ['a video file with a javascript: address', `<video src="javascript:alert(1)"></video>`, 'video'],
    ['a video file with a huge address', `<video src="https://a.example/${'x'.repeat(MAX_URL)}.mp4"></video>`, 'video'],
    ['a podcast player', '<iframe src="https://playlist.megaphone.fm?p=TBIEA2761282490&episodes=1"></iframe>', 'embed'],
    ['a look-alike YouTube host', '<iframe src="https://www.youtube.com.evil.example/embed/tfOgKEYbdV8"></iframe>', 'embed'],
    ['a YouTube player over http', '<iframe src="http://www.youtube.com/embed/tfOgKEYbdV8"></iframe>', 'embed'],
    ['a malformed YouTube id', '<iframe src="https://www.youtube.com/embed/not-an-id!"></iframe>', 'embed'],
    ['a YouTube page that isn\'t a player', '<iframe src="https://www.youtube.com/watch?v=tfOgKEYbdV8"></iframe>', 'embed'],
    ['a malformed Vimeo id', '<iframe src="https://player.vimeo.com/video/abc"></iframe>', 'embed'],
    ['a look-alike Vimeo host', '<iframe src="https://player.vimeo.com.evil.example/video/1243971093"></iframe>', 'embed'],
    ['a malformed VideoPress id', '<iframe src="https://videopress.com/embed/../../x"></iframe>', 'embed'],
    ['a look-alike VideoPress host', '<iframe src="https://videopress.com.evil.example/embed/4cLTLvfD"></iframe>', 'embed'],
    ['a VideoPress page that isn\'t a player', '<iframe src="https://videopress.com/v/4cLTLvfD"></iframe>', 'embed'],
    ['a TikTok page that isn\'t a player', '<iframe src="https://www.tiktok.com/@someone/video/7718494003909381389"></iframe>', 'embed'],
    ['a malformed TikTok id', '<iframe src="https://www.tiktok.com/player/v1/abc"></iframe>', 'embed'],
    ['a look-alike TikTok host', '<iframe src="https://www.tiktok.com.evil.example/player/v1/7718494003909381389"></iframe>', 'embed'],
    ['a TikTok player over http', '<iframe src="http://www.tiktok.com/player/v1/7718494003909381389"></iframe>', 'embed'],
  ])('%s is omitted, as before', (_, html, kind) => {
    const { block, omitted } = only(html);
    expect(block).toEqual({ type: 'omitted', kind });
    expect(omitted).toEqual([kind]);
  });

  test("a page's thumbnail never reaches the block: it's built from the id, or asked of Vimeo", () => {
    const { block } = only('<iframe src="https://www.youtube.com/embed/tfOgKEYbdV8" data-thumbnail="https://evil.example/x.jpg"></iframe>');
    expect(JSON.stringify(block)).not.toMatch(/evil/);
    expect(block).toMatchObject({ thumbnail: 'https://i.ytimg.com/vi/tfOgKEYbdV8/hqdefault.jpg' });
  });
});
