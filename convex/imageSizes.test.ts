/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { BACKFILL_BATCH } from './imageSizes';
import { pngHeader } from './lib/feed/fixtures/png';
import type { Block } from './lib/feed/blocks';
import schema from './schema';
import { runScheduledNow } from '../test/convex-scheduled';

const modules = import.meta.glob('./**/*.ts');

/** Every image answers its header: `/<w>x<h>.png` is that size; anything else is a 404. */
const network = vi.fn(async (url: string) => {
  const size = /\/(\d+)x(\d+)\.png$/.exec(url);
  return size ? new Response(pngHeader(Number(size[1]), Number(size[2]))) : new Response('nope', { status: 404 });
});

beforeEach(() => {
  vi.useFakeTimers();
  network.mockClear();
  vi.stubGlobal('fetch', (url: string) => network(url));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const image = (src: string, size?: { width: number; height: number }): Block => ({ type: 'image', src, ...size });

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email: 'a@example.com' });
    const feedId = await ctx.db.insert('feeds', { userId, url: 'https://s.example.com/feed', title: 'S' });
    return { userId, feedId };
  });
  /** An Article stored before FEE-166: a lead image and blocks, as given. */
  const store = (guid: string, blocks: Block[], lead?: { url: string; size?: { width: number; height: number } }) =>
    t.run(async (ctx) => {
      const articleId = await ctx.db.insert('articles', {
        ...ids,
        guid,
        title: guid,
        publishedAt: 0,
        ...(lead ? { imageUrl: lead.url, ...(lead.size ? { imageSize: lead.size } : {}) } : {}),
      });
      await ctx.db.insert('articleBodies', { userId: ids.userId, articleId, blocks, omitted: [] });
      return articleId;
    });
  const read = (articleId: Id<'articles'>) =>
    t.run(async (ctx) => ({
      imageSize: (await ctx.db.get(articleId))!.imageSize,
      blocks: (await ctx.db.query('articleBodies').withIndex('by_article', (q) => q.eq('articleId', articleId)).unique())!.blocks,
    }));
  return { t, store, read };
}

test('stored Articles get the sizes their images lack, across batches, and a size already known is kept', async () => {
  const { t, store, read } = await setup();
  const many = await Promise.all(Array.from({ length: BACKFILL_BATCH + 3 }, (_, i) => store(`g${i}`, [image(`https://s.example.com/${i + 1}x1.png`)])));
  const mixed = await store('mixed', [image('https://s.example.com/300x600.png'), image('https://s.example.com/40x40.png', { width: 7, height: 7 }), image('https://s.example.com/gone.png')], {
    url: 'https://s.example.com/1600x900.png',
  });
  const known = await store('known', [], { url: 'https://s.example.com/50x50.png', size: { width: 5, height: 5 } });

  await t.action(internal.imageSizes.backfill, {});
  await runScheduledNow(t);

  expect((await read(many.at(-1)!)).blocks).toEqual([image(`https://s.example.com/${BACKFILL_BATCH + 3}x1.png`, { width: BACKFILL_BATCH + 3, height: 1 })]);
  expect(await read(mixed)).toEqual({
    imageSize: { width: 1600, height: 900 },
    blocks: [image('https://s.example.com/300x600.png', { width: 300, height: 600 }), image('https://s.example.com/40x40.png', { width: 7, height: 7 }), image('https://s.example.com/gone.png')],
  });
  expect((await read(known)).imageSize).toEqual({ width: 5, height: 5 });
  // Sized images are never asked about.
  const asked = network.mock.calls.map(([url]) => url);
  expect(asked).not.toContain('https://s.example.com/40x40.png');
  expect(asked).not.toContain('https://s.example.com/50x50.png');
});

test("a body rewritten while its sizes were being read keeps its new blocks, and gains only the sizes that fit them", async () => {
  const { t, store, read } = await setup();
  const articleId = await store('rewritten', [image('https://s.example.com/300x600.png')]);
  // A page read replaces the body after the backfill read it, before it writes.
  await t.mutation(internal.imageSizes.fillSizes, { articleId, sizes: [{ src: 'https://s.example.com/300x600.png', width: 300, height: 600 }] }).then(() =>
    t.run(async (ctx) => {
      const body = (await ctx.db.query('articleBodies').withIndex('by_article', (q) => q.eq('articleId', articleId)).unique())!;
      await ctx.db.patch(body._id, { blocks: [image('https://s.example.com/other.png'), image('https://s.example.com/300x600.png')] });
    }),
  );
  await t.mutation(internal.imageSizes.fillSizes, { articleId, sizes: [{ src: 'https://s.example.com/300x600.png', width: 300, height: 600 }] });
  expect((await read(articleId)).blocks).toEqual([image('https://s.example.com/other.png'), image('https://s.example.com/300x600.png', { width: 300, height: 600 })]);
});
