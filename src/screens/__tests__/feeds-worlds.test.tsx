import { faceOf } from '../../../test/depth';
import { panelOf } from '../../../test/panel';
import { act, fireEvent, userEvent, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { screen } from 'expo-router/testing-library';
import { useState } from 'react';
import { AccessibilityInfo, Animated, AppState, Dimensions, ScrollView, StyleSheet, ToastAndroid } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { Uniwind } from 'uniwind';

import { NativeMenu } from '@/components/native-menu';
import { NativeSheet } from '@/components/native-sheet';
import { READ_IMAGE_OPACITY } from '@/components/article-row-style';
import { publishedAgo, publishedDate } from '@/feeds/format';
import { CHIP_CORNER, depth, depthStyle, ON_CHOSEN, PICTURE_CORNER } from '@/theme/depth';
import { codeThemes, palette, themes } from '@/theme/tokens';
import { spacing } from '@/theme/spacing';
import {
  ADD_FEED_WORLDS,
  ALL_WORLDS,
  FAR_DOWN_WORLDS,
  NEW_ADDRESS_WORLDS,
  NEW_ARTICLES_WORLDS,
  NOT_UPDATING_WORLDS,
  READING_WORLDS,
  RETURN_WORLDS,
  STREAM_WORLDS,
  type AddFeedWorldId,
  type AllWorldId,
  type FarDownWorldId,
  type NewAddressWorldId,
  type NewArticlesWorldId,
  type NotUpdatingWorldId,
  type ReadingWorldId,
  type ReturnWorldId,
  type StreamWorldId,
} from '@/worlds/catalog';
import {
  FIXTURE_ARRIVED_ROWS,
  FIXTURE_MANY_ARRIVED_ROWS,
  FIXTURE_ARTICLE,
  FIXTURE_CHOICES,
  FIXTURE_PREVIEW,
  FIXTURE_PREVIEW_EMPTY,
  FIXTURE_LINK_GROUPS,
  FIXTURE_PAGE_PREVIEW,
  FIXTURE_SITE_PREVIEWS,
  FIXTURE_PREVIEW_UNTITLED,
  FIXTURE_EXTRACTING_ARTICLE,
  FIXTURE_NOW,
  FIXTURE_ROWS,
  FIXTURE_SOCIAL_ROWS,
  FIXTURE_UNEXTRACTED_ARTICLE,
  FIXTURE_UNTITLED_ARTICLE,
} from '@/worlds/fixtures';
import type { ArticleRow, ArticleView, FeedPreview } from '@/feeds/feeds-data';
import { RUNWAY_PHOTO } from '@/worlds/fixture-images';
import { createWorld, type CatalogWorld, type World, type WorldSpec } from '@/worlds/world';
import { touchAndHold, touchThenScroll } from '../../../test/touch';
import { layOutList, renderWorld } from '../../../test/world-router';
import { motion } from '@/theme/motion';

/**
 * The strip behind the status bar (FEED-193, D70): always opaque, in the page colour; tinted once content passes under
 * it, a fade from the surface tone at the top down to the page colour shows over it, so it has no edge.
 */
function expectBacking(theme: 'dark' | 'light', look: 'page' | 'tinted') {
  const backing = screen.getByTestId('status-bar-backing');
  expect(backing).toHaveProp('pointerEvents', 'none');
  expect(backing).toHaveStyle({ backgroundColor: themes[theme].background });
  const tint = within(backing).getByTestId('status-bar-tint', { includeHiddenElements: true });
  expect(tint).toHaveStyle({
    backgroundImage: `linear-gradient(to bottom, ${themes[theme].surface}, ${themes[theme].background})`,
    opacity: look === 'tinted' ? 1 : 0,
  });
}

jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));

let world: World | undefined;
const open = async (spec: WorldSpec, initialUrl?: string) => {
  world = createWorld(spec);
  await renderWorld(world, initialUrl);
  await layOutList('all-list');
  return world;
};
afterEach(() => {
  world?.dispose();
  world = undefined;
  jest.mocked(WebBrowser.openBrowserAsync).mockClear();
});

describe("an untitled Article's row on its Feed's page (FEED-179)", () => {
  const [post] = FIXTURE_SOCIAL_ROWS;

  test.each([
    [1, 3],
    [2, 6],
  ])("at font scale %d, shows its own words where a title goes, in the author's small voice, %d lines at most", async (fontScale, lines) => {
    await open({ colorScheme: 'dark', feeds: 'social', feed: 'fm', fontScale });
    const words = await screen.findByText(post.text!);
    // Literata at the Subtitle's small size, never the headline's (Q29): a post doesn't read as a headline.
    expect(words).toHaveStyle({ fontFamily: 'Literata', fontSize: 15 * fontScale, lineHeight: 22 * fontScale });
    expect(words).toHaveProp('numberOfLines', lines);
  });

  test('TalkBack reads it as its words and its age', async () => {
    await open({ colorScheme: 'dark', feeds: 'social', feed: 'fm' });
    expect(await screen.findByRole('link', { name: `${post.text}, ${publishedAgo(post.publishedAt, FIXTURE_NOW)}` })).toBeOnTheScreen();
  });

  test('a post with a picture keeps the lead image beside its words; one without has none', async () => {
    await open({ colorScheme: 'dark', feeds: 'social', feed: 'fm' });
    const pictured = FIXTURE_SOCIAL_ROWS.find((row) => row.imageUrl)!;
    const plain = FIXTURE_SOCIAL_ROWS.find((row) => row.feedId === 'fm' && !row.imageUrl)!;
    const row = (r: typeof pictured) => screen.findByRole('link', { name: new RegExp(`^${r.text!.slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) });
    expect(within(await row(pictured)).getByTestId('row-image')).toBeOnTheScreen();
    expect(within(await row(plain)).queryByTestId('row-image')).toBeNull();
  });
});

describe('a Brief in All (D80)', () => {
  const linked = FIXTURE_SOCIAL_ROWS.find((row) => row.title && row.authors && row.imageUrl)!;
  const post = FIXTURE_SOCIAL_ROWS.find((row) => row.text && row.imageUrl)!;
  const nameOf = (row: ArticleRow) => `${row.title ?? row.text}, ${row.feedTitle}, ${publishedAgo(row.publishedAt, FIXTURE_NOW)}`;

  test.each([
    [1, 2],
    [2, 4],
  ])('at font scale %d, its source, then its words in the small voice, %d lines at most; no byline and no picture', async (fontScale, lines) => {
    await open({ colorScheme: 'dark', feeds: 'social', fontScale });
    for (const brief of [linked, post]) {
      // TalkBack hears what's shown: its words, its Feed and its age.
      const row = within(await screen.findByRole('link', { name: nameOf(brief) }));
      expect(row.getByTestId('row-feed-name')).toHaveTextContent(brief.feedTitle);
      const words = row.getByText((brief.title ?? brief.text)!);
      expect(words).toHaveStyle({ fontFamily: 'Literata', fontSize: 15 * fontScale, lineHeight: 22 * fontScale });
      expect(words).toHaveProp('numberOfLines', lines);
      expect(row.queryByText(/^By /)).toBeNull();
      expect(row.queryByTestId('row-image')).toBeNull();
    }
    // An Article's row is as it was.
    expect(screen.getByText(FIXTURE_ROWS[0].title!)).toHaveStyle({ fontSize: 19 * fontScale });
  });

  /** The space between each two rows on screen, in order, with which kinds they are. */
  const gaps = () => {
    const small = new Set(FIXTURE_SOCIAL_ROWS.map(nameOf));
    // Jest leaves spacing as class names, each a step of the scale (D9).
    const step = (view: { props: { className?: string } }, side: 'pt' | 'py') => {
      const name = new RegExp(`\\b${side}-(\\w+)`).exec(view.props.className ?? '')?.[1];
      return name ? spacing[name as keyof typeof spacing] : 0;
    };
    const rows = screen.getAllByTestId('row-space').map((space) => {
      const link = within(space).getByRole('link');
      return { above: step(space, 'pt'), own: step(link, 'py'), brief: small.has(link.props['aria-label'] ?? link.props.accessibilityLabel) };
    });
    return rows.slice(1).map((row, i) => ({ briefs: rows[i].brief && row.brief, mixed: rows[i].brief !== row.brief, gap: rows[i].own + row.above + row.own }));
  };

  test('Briefs sit 16 apart, and 32 from an Article, as two Articles do; so too once new Articles arrive', async () => {
    const w = await open({ colorScheme: 'dark', feeds: 'social', arrivals: 'later' });
    await screen.findAllByRole('link');
    const check = () => {
      const all = gaps();
      expect(all.some(({ briefs }) => briefs)).toBe(true);
      expect(all.some(({ mixed }) => mixed)).toBe(true);
      for (const { briefs, gap } of all) expect(gap).toBe(briefs ? 16 : 32);
    };
    check();
    await act(async () => w.feeds.arrive());
    await layOutList('all-list');
    check();
  });

  test('tapping it opens it', async () => {
    const w = await open({ colorScheme: 'dark', feeds: 'social' });
    await userEvent.press(await screen.findByRole('link', { name: nameOf(linked) }));
    expect(w.feedsLog.read).toEqual([linked.id]);
  });
});

const UNTITLED_TEXT = 'The garden is finally coloured for autumn: the maple by the gate went red overnight.';

describe('an untitled Article opened (FEED-179, FEED-180)', () => {
  test('shows its words and its Feed, with no headline, never a blank page', async () => {
    await open({ colorScheme: 'dark', section: 'article', article: 'untitled' });
    expect(await screen.findByText(UNTITLED_TEXT)).toBeOnTheScreen();
    expect(screen.getByRole('link', { name: 'Jane Example, open its Articles' })).toBeOnTheScreen();
    expect(screen.queryAllByRole('heading')).toHaveLength(0);
  });

  test('opening it marks it Read (P7)', async () => {
    const w = await open({ colorScheme: 'dark', section: 'article', article: 'untitled' });
    await screen.findByText(UNTITLED_TEXT);
    expect(w.feedsLog.read).toHaveLength(1);
  });

  test('its links open in the browser, and Open original opens the post on its server (Q8)', async () => {
    const user = userEvent.setup();
    await open({ colorScheme: 'dark', section: 'article', article: 'untitled' });
    await user.press(await screen.findByRole('link', { name: 'garden.example/autumn' }));
    expect(WebBrowser.openBrowserAsync).toHaveBeenLastCalledWith('https://garden.example/autumn');
    await user.press(screen.getByRole('button', { name: 'Open original' }));
    expect(WebBrowser.openBrowserAsync).toHaveBeenLastCalledWith(FIXTURE_UNTITLED_ARTICLE.link);
  });
});

describe('All', () => {
  type Shows = {
    rows: number;
    read: number;
    empty: boolean;
    refreshing: boolean;
    theme: 'dark' | 'light';
    titleSize: number;
    selected: string | null;
    /** Rows that name their Feed: none when one Feed is chosen, since its chip names it (FEE-42). */
    feedNames: number;
    /** The line under the Feeds title (FEE-47): when All was last updated, or that it's updating. */
    updated: string | null;
    /** A chosen Feed with no Articles yet offers Remove, by its name (Q34, FEE-97); null otherwise. */
    remove: string | null;
    /** The chip's menu, open: its one action, by name (FEE-97); null when closed. */
    renames: string | null;
    /** How a row's picture replaces its thumbhash's blur when it arrives (FEE-167): a short fade, or at once. */
    imageSwap: 'fade' | 'instant';
    /** The floating Add a Feed button (FEED-176): there once there are Feeds; the empty state has its own. */
    fab: boolean;
  };
  const ROWS = FIXTURE_ROWS.length;
  const READ = FIXTURE_ROWS.filter((r) => r.read).length;
  const VERGE_ROWS = FIXTURE_ROWS.filter((r) => r.feedId === 'f1').length;
  const SOCIAL_ROWS = ROWS + FIXTURE_SOCIAL_ROWS.length;
  const MASTODON_ROWS = FIXTURE_SOCIAL_ROWS.filter((r) => r.feedId === 'fm').length;
  const social = { rows: SOCIAL_ROWS, read: READ, empty: false, refreshing: false, titleSize: 40, selected: 'All', feedNames: SOCIAL_ROWS, updated: 'Updated 5 min ago', remove: null, renames: null, imageSwap: 'fade', fab: true } as const;
  const pictures = { rows: ROWS, read: READ, empty: false, refreshing: false, titleSize: 40, selected: 'All', feedNames: ROWS, updated: 'Updated 5 min ago', remove: null, renames: null, imageSwap: 'fade', fab: true } as const;
  const longName = { ...pictures, rows: VERGE_ROWS, read: 1, selected: 'The Verge - Full RSS for subscribers | The Verge', feedNames: 0 } as const;
  const SHOWS: Record<AllWorldId, Shows> = {
    'all-dark': { rows: ROWS, read: READ, empty: false, refreshing: false, theme: 'dark', titleSize: 40, selected: 'All', feedNames: ROWS, updated: 'Updated 5 min ago', remove: null, renames: null, imageSwap: 'fade', fab: true },
    'all-light': { rows: ROWS, read: READ, empty: false, refreshing: false, theme: 'light', titleSize: 40, selected: 'All', feedNames: ROWS, updated: 'Updated 5 min ago', remove: null, renames: null, imageSwap: 'fade', fab: true },
    'all-read': { rows: ROWS, read: ROWS, empty: false, refreshing: false, theme: 'dark', titleSize: 40, selected: 'All', feedNames: ROWS, updated: 'Updated 5 min ago', remove: null, renames: null, imageSwap: 'fade', fab: true },
    'all-empty': { rows: 0, read: 0, empty: true, refreshing: false, theme: 'dark', titleSize: 40, selected: '', feedNames: 0, updated: null, remove: null, renames: null, imageSwap: 'fade', fab: false },
    'all-empty-light': { rows: 0, read: 0, empty: true, refreshing: false, theme: 'light', titleSize: 40, selected: '', feedNames: 0, updated: null, remove: null, renames: null, imageSwap: 'fade', fab: false },
    'all-empty-largest-font': { rows: 0, read: 0, empty: true, refreshing: false, theme: 'dark', titleSize: 80, selected: '', feedNames: 0, updated: null, remove: null, renames: null, imageSwap: 'fade', fab: false },
    'all-loading': { rows: 0, read: 0, empty: false, refreshing: false, theme: 'dark', titleSize: 40, selected: '', feedNames: 0, updated: null, remove: null, renames: null, imageSwap: 'fade', fab: false },
    'all-refreshing': { rows: ROWS, read: READ, empty: false, refreshing: true, theme: 'light', titleSize: 40, selected: 'All', feedNames: ROWS, updated: 'Updating…', remove: null, renames: null, imageSwap: 'fade', fab: true },
    'all-largest-font': { rows: ROWS, read: READ, empty: false, refreshing: false, theme: 'dark', titleSize: 80, selected: 'All', feedNames: ROWS, updated: 'Updated 5 min ago', remove: null, renames: null, imageSwap: 'fade', fab: true },
    'all-feed': { rows: VERGE_ROWS, read: 1, empty: false, refreshing: false, theme: 'dark', titleSize: 40, selected: 'The Verge', feedNames: 0, updated: 'Updated 5 min ago', remove: null, renames: null, imageSwap: 'fade', fab: true },
    'all-feed-light': { rows: 1, read: 0, empty: false, refreshing: false, theme: 'light', titleSize: 40, selected: 'Calm Notes', feedNames: 0, updated: 'Updated 5 min ago', remove: null, renames: null, imageSwap: 'fade', fab: true },
    // FEED-237: a very long name as the title: whole to TalkBack, however it's drawn.
    'feed-long-name': { ...longName, theme: 'dark' },
    'feed-long-name-light': { ...longName, theme: 'light' },
    'feed-long-name-largest-font': { ...longName, theme: 'dark', titleSize: 80 },
    // FEE-93: empty only for a Feed that has never had an Article.
    'all-feed-empty': { rows: 0, read: 0, empty: false, refreshing: false, theme: 'dark', titleSize: 40, selected: 'Farnam Street', feedNames: 0, updated: 'Updated 5 min ago', remove: 'Remove Farnam Street', renames: null, imageSwap: 'fade', fab: true },
    // FEE-93: a rare writer's last two posts, months old, one Read; never an empty page.
    'feed-rare': { rows: 2, read: 1, empty: false, refreshing: false, theme: 'dark', titleSize: 40, selected: 'Daring Fireball', feedNames: 0, updated: 'Updated 5 min ago', remove: null, renames: null, imageSwap: 'fade', fab: true },
    'feed-rare-light': { rows: 2, read: 1, empty: false, refreshing: false, theme: 'light', titleSize: 40, selected: 'Daring Fireball', feedNames: 0, updated: 'Updated 5 min ago', remove: null, renames: null, imageSwap: 'fade', fab: true },
    // FEE-93: a frequent site shows its whole last 30 days, more than five.
    'feed-frequent': { rows: VERGE_ROWS + 4, read: 1, empty: false, refreshing: false, theme: 'dark', titleSize: 40, selected: 'The Verge', feedNames: 0, updated: 'Updated 5 min ago', remove: null, renames: null, imageSwap: 'fade', fab: true },
    'all-many-feeds': { rows: ROWS, read: READ, empty: false, refreshing: false, theme: 'dark', titleSize: 40, selected: 'All', feedNames: ROWS, updated: 'Updated 5 min ago', remove: null, renames: null, imageSwap: 'fade', fab: true },
    'all-many-feeds-largest-font': {
      rows: ROWS,
      read: READ,
      empty: false,
      refreshing: false,
      theme: 'light',
      titleSize: 80,
      selected: 'All',
      feedNames: ROWS,
      updated: 'Updated 5 min ago',
      remove: null,
      renames: null,
      imageSwap: 'fade',
      fab: true,
    },
    // D79: a long-pressed chip holds Remove and Rename; naming it, only its field and Save.
    'feed-edit': { rows: VERGE_ROWS, read: 1, empty: false, refreshing: false, theme: 'dark', titleSize: 40, selected: 'The Verge', feedNames: 0, updated: 'Updated 5 min ago', remove: 'Remove The Verge', renames: 'Rename The Verge', imageSwap: 'fade', fab: true },
    'feed-edit-light': { rows: VERGE_ROWS, read: 1, empty: false, refreshing: false, theme: 'light', titleSize: 40, selected: 'The Verge', feedNames: 0, updated: 'Updated 5 min ago', remove: 'Remove The Verge', renames: 'Rename The Verge', imageSwap: 'fade', fab: true },
    'feed-edit-largest-font': { rows: VERGE_ROWS, read: 1, empty: false, refreshing: false, theme: 'dark', titleSize: 80, selected: 'The Verge', feedNames: 0, updated: 'Updated 5 min ago', remove: 'Remove The Verge', renames: 'Rename The Verge', imageSwap: 'fade', fab: true },
    'feed-naming': { rows: VERGE_ROWS, read: 1, empty: false, refreshing: false, theme: 'dark', titleSize: 40, selected: null, feedNames: 0, updated: 'Updated 5 min ago', remove: null, renames: null, imageSwap: 'fade', fab: true },
    'feed-naming-light': { rows: VERGE_ROWS, read: 1, empty: false, refreshing: false, theme: 'light', titleSize: 40, selected: null, feedNames: 0, updated: 'Updated 5 min ago', remove: null, renames: null, imageSwap: 'fade', fab: true },
    'all-remove-animations': { rows: ROWS, read: READ, empty: false, refreshing: false, theme: 'dark', titleSize: 40, selected: 'All', feedNames: ROWS, updated: 'Updated 5 min ago', remove: null, renames: null, imageSwap: 'instant', fab: true },
    // FEE-167: the pictures are still on their way; each square is its picture's blur until it arrives.
    'all-images-loading': { ...pictures, theme: 'dark' },
    'all-images-loading-light': { ...pictures, theme: 'light' },
    'all-images-loading-remove-animations': { ...pictures, theme: 'dark', imageSwap: 'instant', fab: true },
    'all-offline': { rows: ROWS, read: READ, empty: false, refreshing: false, theme: 'dark', titleSize: 40, selected: 'All', feedNames: ROWS, updated: 'Offline · updated 5 min ago', remove: null, renames: null, imageSwap: 'fade', fab: true },
    'all-offline-light': { rows: ROWS, read: READ, empty: false, refreshing: false, theme: 'light', titleSize: 40, selected: 'All', feedNames: ROWS, updated: 'Offline · updated 5 min ago', remove: null, renames: null, imageSwap: 'fade', fab: true },
    // FEED-179: untitled posts take their place among titled Articles, newest first, every one naming its Feed.
    // D80: they're Briefs, with a link blog's posts.
    'all-social': { ...social, theme: 'dark' },
    'all-social-light': { ...social, theme: 'light' },
    'all-social-largest-font': { ...social, theme: 'dark', titleSize: 80 },
    'feed-social': { ...social, rows: MASTODON_ROWS, read: 0, selected: 'Jane Example', feedNames: 0, theme: 'dark' },
  };

  test.each(ALL_WORLDS)('$label', async ({ id, spec }) => {
    const shows = SHOWS[id];
    await open(spec);
    // A world with a chip being edited: the gallery opens it at once; here, a long-press does, then the pencil (D79).
    if ('chipEdit' in spec) {
      await userEvent.longPress(await screen.findByRole('tab', { name: 'The Verge' }));
      if ('naming' in spec.chipEdit) {
        await userEvent.press(screen.getByRole('button', { name: 'Rename The Verge' }));
        expect(screen.getByLabelText('Name')).toHaveProp('value', 'The Verge');
        expect(screen.getByRole('button', { name: 'Save name' })).toBeOnTheScreen();
      }
    }
    // The title names what's on screen (FEED-237): the chosen Feed, or Feeds on All, on one line.
    const title = shows.selected === null ? 'The Verge' : ['', 'All'].includes(shows.selected) ? 'Feeds' : shows.selected;
    const heading = within(await screen.findByTestId('top-bar')).getByRole('heading', { name: title });
    // A wait is never blank (FEED-240): the page's shape, in grey, once it has lasted a moment.
    if (id === 'all-loading') expect(await screen.findByRole('progressbar', { name: 'Loading Articles' })).toBeOnTheScreen();
    else expect(screen.queryByRole('progressbar')).not.toBeOnTheScreen();
    expect(heading).toHaveStyle({ fontSize: shows.titleSize });
    expect(heading).toHaveProp('numberOfLines', 1);
    expect(screen.queryAllByRole('link')).toHaveLength(shows.rows);
    expect(screen.queryAllByRole('link', { name: /, Read$/ })).toHaveLength(shows.read);
    // One way in to Add a Feed (FEED-176): the floating button once there are Feeds, the empty state's own before.
    expect(screen.queryAllByRole('button', { name: 'Add a Feed' })).toHaveLength(shows.fab || shows.empty ? 1 : 0);
    const fab = screen.queryByTestId('floating-button');
    if (shows.fab) {
      const button = within(fab!).getByRole('button', { name: 'Add a Feed' });
      // Forest, "do this" (FEED-236), over the rows: a rounded square, its + in cream in both themes.
      expect(faceOf(button)).toMatchObject({ ...depthStyle(shows.theme, 'action'), borderRadius: 16 });
      for (const stroke of within(fab!).getAllByTestId('plus-arrow-stroke', { includeHiddenElements: true })) {
        expect(stroke).toHaveStyle({ backgroundColor: palette.cream });
      }
    } else {
      expect(fab).not.toBeOnTheScreen();
    }
    if (shows.empty) {
      expect(screen.getByText('Add a Feed to see its Articles here.')).toBeOnTheScreen();
      const add = screen.getByRole('button', { name: 'Add a Feed' });
      expect(add).toBeEnabled();
      // The one thing to do here (FEED-236): Forest, across the page.
      expect(faceOf(add)).toMatchObject({ ...depthStyle(shows.theme, 'action'), borderRadius: 28 });
      expect(add).toHaveProp('className', expect.stringContaining('self-stretch'));
    } else {
      expect(screen.queryByText('Add a Feed to see its Articles here.')).not.toBeOnTheScreen();
    }
    if (!shows.empty && shows.rows > 0) {
      expect(screen.getByTestId('all-list').props.refreshControl.props.refreshing).toBe(shows.refreshing);
    }
    if (shows.updated) expect(screen.getByTestId('updated-line')).toHaveAccessibleName(shows.updated);
    else expect(screen.queryByTestId('updated-line')).not.toBeOnTheScreen();
    // Nothing manages Feeds any more but a chip's own Remove and Rename (D79).
    expect(screen.queryByText(/Manage/)).not.toBeOnTheScreen();
    expect(screen.queryAllByRole('button', { name: /^Remove / })).toHaveLength(shows.remove ? 1 : 0);
    if (shows.remove) expect(screen.getByRole('button', { name: shows.remove })).toBeOnTheScreen();
    expect(screen.queryAllByRole('button', { name: /^Rename / })).toHaveLength(shows.renames ? 1 : 0);
    if (shows.renames) expect(screen.getByRole('button', { name: shows.renames })).toBeOnTheScreen();
    expect(screen.queryByRole('menuitem')).not.toBeOnTheScreen();
    if (shows.selected) expect(screen.getByRole('tab', { selected: true })).toHaveAccessibleName(shows.selected);
    expect(screen.queryAllByTestId('row-feed-name')).toHaveLength(shows.feedNames);
    // Every row picture with a thumbhash draws its blur, cropped like the picture, until the picture replaces it (FEE-167).
    for (const image of screen.queryAllByTestId('row-image')) {
      const { placeholder, placeholderContentFit, transition } = image.props;
      if (!placeholder) {
        expect(transition ?? null).toBeNull();
        continue;
      }
      // expo-image hands its native view a thumbhash as a `thumbhash:/` address.
      expect(placeholder).toEqual([{ uri: expect.stringMatching(/^thumbhash:\//) }]);
      expect(placeholderContentFit).toBe('cover');
      expect(transition ?? null).toEqual(shows.imageSwap === 'fade' ? motion.thumbnailArrive : null);
    }
    // At the top the strip behind the status bar is the page's own colour, so it can't be seen (FEED-193).
    expectBacking(shows.theme, 'page');
    expect(Uniwind.currentTheme).toBe(shows.theme);
  });

  // FEE-94: Pinned is gone: no Pinned chip, group or tray. FEE-97: a Feed's chip holds Remove, on a long-press and for TalkBack.
  test.each(['dark', 'light'] as const)(
    'the chip row in %s: All, then one chip per Feed, named by the Feed alone; no + chip and no Pinned (P5, P9, FEE-44, FEE-94)',
    async (colorScheme) => {
      await open({ colorScheme, feeds: 'some' });
      const tabs = await screen.findAllByRole('tab');
      const names = ['All', 'The Verge', 'Calm Notes', 'Daring Fireball'];
      expect(tabs).toHaveLength(names.length);
      tabs.forEach((tab, i) => expect(tab).toHaveAccessibleName(names[i]));
      expect(screen.queryByText('+')).not.toBeOnTheScreen();
      expect(screen.queryByRole('tab', { name: /Pinned/ })).not.toBeOnTheScreen();
      expect(screen.queryByTestId('pinned-tray', { includeHiddenElements: true })).not.toBeOnTheScreen();
      expect(screen.queryByTestId('pinned-glyph', { includeHiddenElements: true })).not.toBeOnTheScreen();
      expect(tabs[0].props.onLongPress).toBeUndefined();
      expect(tabs[0].props.accessibilityActions ?? []).toEqual([]);
      tabs.slice(1).forEach((tab, i) =>
        expect(tab.props.accessibilityActions).toEqual([
          { name: 'rename', label: `Rename ${names[i + 1]}` },
          { name: 'remove', label: `Remove ${names[i + 1]}` },
        ]),
      );
    },
  );

  test('the top bar: the Feeds title, the Updated line and the account circle; Add a Feed floats below (FEED-176)', async () => {
    await open({ colorScheme: 'dark', feeds: 'some' });
    const bar = await screen.findByTestId('top-bar');
    // It fades with the rows it names (FEED-237).
    expect(within(within(bar).getByTestId('slide-fade')).getByRole('heading', { name: 'Feeds' })).toBeOnTheScreen();
    expect(within(bar).getByTestId('updated-line')).toBeOnTheScreen();
    expect(within(bar).getAllByRole('button').map((button) => button.props.accessibilityLabel)).toEqual(['Account, Ada Lovelace']);
    expect(within(screen.getByTestId('floating-button')).getByRole('button', { name: 'Add a Feed' })).toBeOnTheScreen();
  });

  test("a long Feed name is short on its chip, but TalkBack hears all of it (FEE-44)", async () => {
    await open({ colorScheme: 'dark', feeds: 'some', chips: 'many' });
    const chip = await screen.findByRole('tab', { name: 'The Verge - Full RSS for subscribers | The Verge' });
    expect(chip).toBeOnTheScreen();
    expect(screen.getByText('The Verge - Full…')).toBeOnTheScreen();
  });

  test('the chosen chip is brought into view once: a scroll or a Feed added later never pulls the row back (FEE-44)', async () => {
    await open({ colorScheme: 'dark', feeds: 'some', chips: 'many' }, '/?feed=f8');
    await screen.findAllByRole('tab');
    const row = screen.getByTestId('chip-row');
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    const layout = (width: number, x = 0) => ({ nativeEvent: { layout: { x, y: 0, width, height: 48 } } });
    await fireEvent(screen.getByRole('tab', { name: 'Kottke' }).parent!, 'layout', layout(90, 1100));
    await fireEvent(row, 'layout', layout(400));
    await fireEvent(row, 'contentSizeChange', 1200, 48);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('chip-fade-end')).toBeOnTheScreen();
    scrollTo.mockClear();
    // The person scrolls back to the start, then a Feed is added: the row's size changes, and it stays where it was left.
    await fireEvent(row, 'scrollEndDrag', { nativeEvent: { contentOffset: { x: 0, y: 0 } } });
    await fireEvent(row, 'contentSizeChange', 1300, 48);
    await fireEvent(row, 'layout', layout(420));
    expect(scrollTo).not.toHaveBeenCalled();
    scrollTo.mockRestore();
  });

  test('a chip chosen by a link, past the edge of the row, scrolls into view (FEE-44)', async () => {
    await open({ colorScheme: 'dark', feeds: 'some', chips: 'many' }, '/?feed=f8');
    await screen.findAllByRole('tab');
    const row = screen.getByTestId('chip-row');
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    const layout = (width: number, x = 0) => ({ nativeEvent: { layout: { x, y: 0, width, height: 48 } } });
    // Kottke, the last chip, sits at 1100 of a 1200-wide row that shows 400.
    await fireEvent(screen.getByRole('tab', { name: 'Kottke' }).parent!, 'layout', layout(90, 1100));
    await fireEvent(row, 'layout', layout(400));
    await fireEvent(row, 'contentSizeChange', 1200, 48);
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ x: 1100 - spacing.section }));
    scrollTo.mockRestore();
  });


  /** A pill's corner: half its height, a 20-point line grown with the font size (Jest's phone has its own), and 8 above and below. */
  const pillCorner = (fontScale = 1) => Math.max(40, 20 * fontScale * Dimensions.get('window').fontScale + 16) / 2;

  // FEED-234: the chosen chip is Gold and a rounded square, the rest flat pills. Each is checked as its level from the theme.
  test.each(['dark', 'light'] as const)('in %s, the chosen chip is filled Gold with squarer corners, the rest are flat pills, and none has an outline', async (colorScheme) => {
    await open({ colorScheme, feeds: 'some' });
    await screen.findAllByRole('tab');
    const all = screen.getByRole('tab', { name: 'All' });
    const calm = screen.getByRole('tab', { name: 'Calm Notes' });
    expect(faceOf(all)).toMatchObject({ ...depthStyle(colorScheme, 'chosen'), borderRadius: CHIP_CORNER.chosen });
    expect(faceOf(calm)).toMatchObject({ ...depthStyle(colorScheme, 'tonal'), borderRadius: pillCorner() });
    for (const chip of [all, calm]) expect(chip).not.toHaveStyle({ borderWidth: expect.any(Number) });
    // Still quieter than the chosen one: muted text on its face, and Midnight on Gold.
    expect(within(calm).getByText('Calm Notes')).toHaveStyle({ color: themes[colorScheme].textMuted });
    expect(within(all).getByText('All')).toHaveStyle({ color: ON_CHOSEN.text });
  });

  test('at the largest font size a chip grows with its name, and is still a pill (Q16)', async () => {
    await open({ colorScheme: 'dark', feeds: 'some', fontScale: 2 });
    expect(faceOf((await screen.findAllByRole('tab', { name: 'Calm Notes' }))[0])).toMatchObject({ borderRadius: pillCorner(2) });
  });

  test.each(['dark', 'light'] as const)('in %s, a chip under the finger takes the pressed face and tighter corners, until let go', async (colorScheme) => {
    await open({ colorScheme, feeds: 'some' });
    const calm = (await screen.findAllByRole('tab', { name: 'Calm Notes' }))[0];
    await fireEvent(calm, 'pressIn');
    expect(faceOf(screen.getByRole('tab', { name: 'Calm Notes' }))).toMatchObject({
      ...depthStyle(colorScheme, 'pressed'),
      borderRadius: CHIP_CORNER.pressed,
    });
    await fireEvent(calm, 'pressOut');
    expect(faceOf(screen.getByRole('tab', { name: 'Calm Notes' }))).toMatchObject({ ...depthStyle(colorScheme, 'tonal'), borderRadius: pillCorner() });
  });

  // FEE-148: the chip row scrolls, so it clips what's drawn outside it; a lifted chip's shadow must fit inside.
  test.each(['dark', 'light'] as const)('in %s, a lifted chip\'s shadow is drawn in full, and the first row sits where it did', async (colorScheme) => {
    await open({ colorScheme, feeds: 'some' });
    const row = await screen.findByTestId('chip-row');
    const below = StyleSheet.flatten(row.props.contentContainerStyle).paddingBottom as number;
    const { y, blur } = depth[colorScheme].raised.shadow;
    expect(below).toBeGreaterThanOrEqual(y + blur);
    expect(below + (StyleSheet.flatten(row.props.style)?.marginBottom as number ?? 0)).toBe(spacing.related);
  });

  // FEE-147: the chip row scrolls sideways, so a chip waits a moment before it sinks: a swipe that starts on it never does.
  test('a swipe that starts on a chip never sinks it', async () => {
    await open({ colorScheme: 'dark', feeds: 'some' });
    const calm = (await screen.findAllByRole('tab', { name: 'Calm Notes' }))[0];
    const sank = jest.fn();
    await touchThenScroll(calm, 50, () => sank(faceOf(screen.getByRole('tab', { name: 'Calm Notes' }))));
    expect(sank).toHaveBeenCalledWith(expect.objectContaining(depthStyle('dark', 'tonal')));
  });

  test('a finger that stays on a chip still sinks it, a moment after it lands', async () => {
    await open({ colorScheme: 'dark', feeds: 'some' });
    const calm = (await screen.findAllByRole('tab', { name: 'Calm Notes' }))[0];
    await touchAndHold(calm, 150, () =>
      expect(faceOf(screen.getByRole('tab', { name: 'Calm Notes' }))).toMatchObject(depthStyle('dark', 'pressed')),
    );
  });

  test("tapping a Feed's chip shows only its Articles; tapping All shows everything again", async () => {
    const user = userEvent.setup();
    await open({ colorScheme: 'dark', feeds: 'some' });
    await user.press(await screen.findByRole('tab', { name: 'Calm Notes' }));
    await layOutList('all-list');
    expect(screen.getByRole('tab', { name: 'Calm Notes' })).toBeSelected();
    expect(screen.getAllByRole('link')).toHaveLength(1);
    await user.press(screen.getByRole('tab', { name: 'All' }));
    await layOutList('all-list');
    expect(screen.getAllByRole('link')).toHaveLength(FIXTURE_ROWS.length);
  });

  test("a long Feed name stays on one line, so a chip can't run off the screen (Q16)", async () => {
    await open({ colorScheme: 'dark', feeds: 'some', fontScale: 2 });
    await screen.findAllByRole('tab');
    expect(screen.getByText('Daring Fireball')).toHaveProp('numberOfLines', 1);
  });

  test('a wait that ends quickly never shows the grey shapes; offline, they never show at all (FEED-240)', async () => {
    jest.useFakeTimers();
    try {
      await open({ colorScheme: 'dark', feeds: 'loading' });
      await act(async () => jest.advanceTimersByTime(400));
      expect(screen.queryByRole('progressbar')).not.toBeOnTheScreen();
      await act(async () => jest.advanceTimersByTime(200));
      expect(screen.getByRole('progressbar', { name: 'Loading Articles' })).toBeOnTheScreen();
      await act(async () => world!.feeds.setNetwork('offline'));
      await act(async () => jest.advanceTimersByTime(3000));
      expect(screen.queryByRole('progressbar')).not.toBeOnTheScreen();
    } finally {
      jest.useRealTimers();
    }
  });

  // FEE-93: a Feed's page is empty only when the Feed has never had an Article, and says so plainly.
  test('a Feed with no Articles yet says so, by name', async () => {
    await open({ colorScheme: 'dark', feeds: 'some', chips: 'many', feed: 'f4' });
    expect(await screen.findByText('No Articles from Farnam Street yet. New posts will appear here.')).toBeOnTheScreen();
  });

  test("a rare writer's page shows its last posts, newest first, though they're months old; All doesn't", async () => {
    await open({ colorScheme: 'dark', feeds: 'some', feed: 'f3' });
    const rows = await screen.findAllByRole('link');
    expect(rows.map((row) => row.props.accessibilityLabel)).toEqual([
      expect.stringMatching(/^The iPhone’s quiet year/),
      expect.stringMatching(/^Notes on a long summer.*, Read$/),
    ]);
    expect(screen.queryByText(/No Articles from Daring Fireball/)).not.toBeOnTheScreen();
    await userEvent.press(screen.getByRole('tab', { name: 'All' }));
    expect(screen.queryAllByRole('link', { name: /quiet year|long summer/ })).toHaveLength(0);
  });

  test("an old post on a rare writer's page opens in the Reading view", async () => {
    await open({ colorScheme: 'dark', feeds: 'some', feed: 'f3' });
    await userEvent.press((await screen.findAllByRole('link'))[0]);
    expect(screen).toHavePathname('/article/k1');
  });

  test.each([
    ['not one of yours', '/?feed=someone-elses'],
    ['malformed', '/?feed=%3Cscript%3E'],
    ['oversized', `/?feed=${'a'.repeat(500)}`],
    // FEE-94: Pinned is gone; an old link to it lands on All.
    ['the old Pinned view', '/?feed=pinned'],
  ])('a link to a Feed that is %s opens All (Q25)', async (_case, url) => {
    await open({ colorScheme: 'dark', feeds: 'some' }, url);
    expect(await screen.findByRole('tab', { selected: true })).toHaveAccessibleName('All');
  });

  // FEE-117: a chip changes state the Material way: its face and label ease (`chipSettle`), nothing springs.
  describe('choosing a chip eases its colour, with no bounce (D12, Q17)', () => {
    let spring: jest.SpyInstance;
    beforeEach(() => {
      spring = jest.spyOn(Animated, 'spring');
    });
    afterEach(() => spring.mockRestore());

    test.each([false, true])('with Remove animations %s, the chosen chip changes with nothing springing or scaling', async (reduceMotion) => {
      const user = userEvent.setup();
      await open({ colorScheme: 'dark', feeds: 'some', reduceMotion });
      await user.press(await screen.findByRole('tab', { name: 'Calm Notes' }));
      // A tap quicker than the press delay (FEE-147) still shows its press, for React Native's 130 ms minimum.
      await act(async () => jest.advanceTimersByTime(200));
      const chip = screen.getByRole('tab', { name: 'Calm Notes' });
      expect(chip).toBeSelected();
      expect(faceOf(chip)).toMatchObject({ ...depthStyle('dark', 'chosen'), borderRadius: CHIP_CORNER.chosen });
      expect(within(chip).getByText('Calm Notes')).toHaveStyle({ color: ON_CHOSEN.text });
      expect(spring).not.toHaveBeenCalled();
      expect(JSON.stringify(StyleSheet.flatten(chip.props.style) ?? {})).not.toContain('scale');
    });
  });

  test('pulling down asks every Feed to refresh, from the server (Q21)', async () => {
    const w = await open({ colorScheme: 'dark', feeds: 'some' });
    const list = await screen.findByTestId('all-list');
    await act(() => list.props.refreshControl.props.onRefresh());
    expect(w.feedsLog.refreshes).toBe(1);
  });

  test('each Article reads its title, Feed, when it was published and Read to TalkBack, newest first (Q15)', async () => {
    await open({ colorScheme: 'dark', feeds: 'some' });
    const rows = await screen.findAllByRole('link');
    const [first, second] = FIXTURE_ROWS;
    expect(rows[0]).toHaveAccessibleName(`${first.title}, By Terrence O’Brien, The Verge, ${publishedAgo(first.publishedAt, FIXTURE_NOW)}`);
    expect(rows[1]).toHaveAccessibleName(
      `${second.title}, By Emma Roth and Jay Peters, The Verge, ${publishedAgo(second.publishedAt, FIXTURE_NOW)}, Read`,
    );
    const [, , third] = FIXTURE_ROWS;
    expect(rows[2]).toHaveAccessibleName(`${third.title}, The Verge, ${publishedAgo(third.publishedAt, FIXTURE_NOW)}`);
  });

  test("a row reads meta, then title, then the authors; a row with none has no byline (FEE-41, FEE-132)", async () => {
    await open({ colorScheme: 'dark', feeds: 'some' });
    await screen.findAllByRole('link');
    const [first] = FIXTURE_ROWS;
    const order = screen.getAllByText(/.+/).map((node) => node.props.children).filter((text) => typeof text === 'string');
    expect(order.indexOf(publishedAgo(first.publishedAt, FIXTURE_NOW))).toBeLessThan(order.indexOf(first.title));
    expect(order.indexOf(first.title)).toBeLessThan(order.indexOf('By Terrence O’Brien'));
    expect(screen.getByText('By Emma Roth and Jay Peters')).toHaveProp('numberOfLines', 1);
    expect(screen.getAllByText(/^By /)).toHaveLength(2);
  });

  test.each([
    [1, 96],
    // It grows with large text only so far, so the title keeps its room (Q16).
    [2, 120],
  ])('at font scale %d, a row shows its lead image as a %d dp square, and never its Subtitle (P12, FEE-132)', async (fontScale, side) => {
    await open({ colorScheme: 'dark', feeds: 'some', fontScale });
    await screen.findAllByRole('link');
    // The Subtitle is the Reading view's, not the row's (FEE-132).
    for (const row of FIXTURE_ROWS) if (row.subtitle) expect(screen.queryByText(row.subtitle)).not.toBeOnTheScreen();
    // Rows 1 and 3 have lead images; 2 and 4 don't, and keep the full width for their words.
    const images = screen.getAllByTestId('row-image');
    expect(images).toHaveLength(2);
    for (const image of images) expect(image).toHaveStyle({ width: side, height: side });
    // The corner it keeps in the Reading view (FEED-235).
    for (const frame of screen.getAllByTestId('row-image-frame')) expect(frame).toHaveStyle({ borderRadius: PICTURE_CORNER, overflow: 'hidden' });
    // A Feed without a favicon shows its initial instead.
    expect(screen.getAllByTestId('row-favicon')).toHaveLength(3);
    expect(screen.getByText('C')).toBeOnTheScreen();
  });

  test.each([
    ["a tiny icon (a placeholder, or blurry at row size) gives way to the Feed's initial", 16, true],
    ['a real icon stays', 32, false],
  ])('%s (D14)', async (_case, width, initial) => {
    await open({ colorScheme: 'dark', feeds: 'some' });
    await screen.findAllByRole('link');
    const [icon] = screen.getAllByTestId('row-favicon');
    await act(async () => fireEvent(icon, 'load', { nativeEvent: { source: { width, height: width } } }));
    expect(screen.queryAllByTestId('row-favicon')).toHaveLength(initial ? 2 : 3);
    if (initial) expect(screen.getByText('T')).toBeOnTheScreen();
    else expect(screen.queryByText('T')).not.toBeOnTheScreen();
  });

  test("an icon that won't load shows the Feed's initial", async () => {
    await open({ colorScheme: 'dark', feeds: 'some' });
    await screen.findAllByRole('link');
    await act(async () => fireEvent(screen.getAllByTestId('row-favicon')[0], 'error', { nativeEvent: { error: 'failed' } }));
    expect(screen.getByText('T')).toBeOnTheScreen();
  });

  test("a row's meta, title and byline are three voices: muted sans, Literata, full sans (Q29, FEE-42, FEE-132)", async () => {
    await open({ colorScheme: 'dark', feeds: 'some' });
    await screen.findAllByRole('link');
    const [first] = FIXTURE_ROWS;
    expect(screen.getAllByTestId('row-feed-name')[0]).toHaveStyle({ fontFamily: 'InstrumentSans' });
    expect(screen.getAllByTestId('row-feed-name')[0]).toHaveProp('className', expect.stringContaining('text-text-muted'));
    expect(screen.getByText(first.title)).toHaveStyle({ fontFamily: 'Literata' });
    const credit = screen.getByText('By Terrence O’Brien');
    expect(credit).toHaveStyle({ fontFamily: 'InstrumentSans' });
    expect(credit).not.toHaveProp('className', expect.stringContaining('text-text-muted'));
  });

  test("with one Feed chosen, rows don't repeat its name, to the eye or to TalkBack (FEE-42)", async () => {
    await open({ colorScheme: 'dark', feeds: 'some', feed: 'f1' });
    const [first] = FIXTURE_ROWS;
    const row = (await screen.findAllByRole('link'))[0];
    expect(row).toHaveAccessibleName(`${first.title}, By Terrence O’Brien, ${publishedAgo(first.publishedAt, FIXTURE_NOW)}`);
    expect(screen.getAllByTestId('row-favicon').length).toBeGreaterThan(0);
  });

  test('switching chips tells the rows which way to slide (FEE-42)', async () => {
    const user = userEvent.setup();
    await open({ colorScheme: 'dark', feeds: 'some' });
    await screen.findAllByRole('link');
    expect(screen.getByTestId('chip-switch')).toHaveProp('index', 0);
    await user.press(screen.getByRole('tab', { name: 'Calm Notes' }));
    expect(screen.getByTestId('chip-switch')).toHaveProp('index', 2);
  });

  test('the title is the chosen Feed, and Feeds again on All (FEED-237)', async () => {
    await open({ colorScheme: 'dark', feeds: 'some' });
    const title = () => within(screen.getByTestId('top-bar')).getByRole('heading');
    await userEvent.press(await screen.findByRole('tab', { name: 'Calm Notes' }));
    expect(title()).toHaveTextContent('Calm Notes');
    await userEvent.press(screen.getByRole('tab', { name: 'All' }));
    expect(title()).toHaveTextContent('Feeds');
  });

  test.each([
    [1, 3],
    [2, 6],
  ])('at font scale %d, a title is %d lines at most: one headline never takes over the list, and large text never cuts it short (FEE-132, Q16)', async (fontScale, lines) => {
    await open({ colorScheme: 'dark', feeds: 'some', fontScale });
    expect(await screen.findByText(FIXTURE_ROWS[0].title)).toHaveProp('numberOfLines', lines);
  });

  test('Read rows are dimmed, never hidden, and nothing counts them (P7)', async () => {
    await open({ colorScheme: 'dark', feeds: 'some' });
    await screen.findAllByRole('link');
    expect(screen.getByText(FIXTURE_ROWS[1].title)).toHaveProp('className', expect.stringContaining('text-text-muted'));
    expect(screen.getByText(FIXTURE_ROWS[0].title)).not.toHaveProp('className', expect.stringContaining('text-text-muted'));
    expect(screen.queryByText(/unread|\b\d+ new\b/i)).not.toBeOnTheScreen();
  });

  test("a Read row's image fades back with its words (P7)", async () => {
    await open({ colorScheme: 'dark', feeds: 'read' });
    await screen.findAllByRole('link');
    for (const image of screen.getAllByTestId('row-image')) expect(image).toHaveStyle({ opacity: READ_IMAGE_OPACITY });
  });

  test('tapping an Article opens its Reading view', async () => {
    const user = userEvent.setup();
    await open({ colorScheme: 'dark', feeds: 'some' });
    await user.press(await screen.findByRole('link', { name: new RegExp(FIXTURE_ROWS[0].title) }));
    expect(await screen.findByRole('heading', { name: FIXTURE_ARTICLE.title })).toBeOnTheScreen();
  });

  test.each([
    ['the empty state', 'none'],
    ['the top bar', 'some'],
  ] as const)('Add a Feed in %s opens the add sheet over Feeds, which stays behind it (FEE-45, Q32)', async (_where, feeds) => {
    const user = userEvent.setup();
    await open({ colorScheme: 'dark', feeds });
    await user.press(await screen.findByRole('button', { name: 'Add a Feed' }));
    expect(jest.mocked(NativeSheet)).toHaveBeenLastCalledWith(expect.objectContaining({ open: true }), undefined);
    expect(within(screen.getByTestId('add-feed-sheet')).getByRole('heading', { name: 'Add a Feed' })).toBeOnTheScreen();
    expect(screen.getByRole('heading', { name: 'Feeds' })).toBeOnTheScreen();
  });

});

describe('Add a Feed, in its sheet over Feeds (FEE-45)', () => {
  const FIELD = 'Address or Handle';
  /** Opens a world on Feeds and taps Add a Feed (the + or the empty state's button): the sheet rises. */
  const openSheet = async (spec: WorldSpec) => {
    const w = await open(spec);
    await userEvent.press(await screen.findByRole('button', { name: 'Add a Feed' }));
    return w;
  };
  const sheet = () => screen.getByTestId('add-feed-sheet');
  /** Previews what's typed, then adds the Feed it shows (FEED-208). */
  const previewThenAdd = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.press(screen.getByRole('button', { name: 'Preview' }));
    await user.press(await screen.findByRole('button', { name: `Add ${FIXTURE_PREVIEW.title}` }));
  };
  const sheetOpen = (open: boolean) =>
    expect(jest.mocked(NativeSheet)).toHaveBeenLastCalledWith(expect.objectContaining({ open }), undefined);
  beforeEach(() => jest.mocked(NativeSheet).mockClear());
  const ERRORS = {
    'not-a-feed': 'That address isn’t an RSS, Atom or JSON feed. Try the site’s feed address.',
    unreachable: 'Couldn’t reach that address. Check it, or enter the site’s feed address.',
    'invalid-url': 'Enter an address or a Handle, like theverge.com or @jane@mastodon.social.',
    'no-feed-found': 'No feed found at that address. Try the site’s feed address.',
    'handle-not-found': 'No account found for that handle. Check the spelling.',
    limited: 'Too many tries. Wait a few minutes.',
  };
  /** What the idle sheet says it can add (FEED-207), each read by TalkBack as one item, in this order. */
  const KINDS = [
    'A website or its feed, theverge.com, or the feed’s own address',
    'A Mastodon or Bluesky account, @jane@mastodon.social, or a profile address',
    'A newsletter, the feed address Kill the Newsletter gives you',
  ];
  /** What a preview world shows (FEED-208): the Feed's name and site, then its Articles' words, in TalkBack's order. */
  type PreviewShows = { name: string; site: string; articles: string[]; of?: { at: number; count: number } };
  const previewShows = ({ title, articles }: FeedPreview, site: string): PreviewShows => ({
    name: title,
    site,
    articles: articles.map((article) => article.title ?? article.text!),
  });
  type Shows = {
    button: 'Preview' | 'Looking…' | 'Adding…' | `Add ${string}`;
    /** A site's menu of its feeds, open (FEED-210): its items, the current one first marked. */
    menu?: boolean;
    preview: PreviewShows | null;
    error: string | null;
    choices: number;
    titleSize: number;
    theme: 'dark' | 'light';
    /** Whether the list of what can be added shows: only with nothing typed and no answer showing. */
    kinds: boolean;
    /** A page's groups of links to choose from (FEED-228), as TalkBack hears each checkbox; none ticked to start. */
    groups: readonly string[];
  };
  const base = { error: null, choices: 0, titleSize: 24, kinds: false, preview: null, groups: [] } as const;
  const GROUPS = FIXTURE_LINK_GROUPS.map(({ name, count, samples }) => `${name}, ${count} links: ${samples.join(', ')}`);
  const kottke = previewShows(FIXTURE_PREVIEW, 'kottke.org');
  /** The Verge's feed at `at` in its menu (FEED-210), read with which of its three it is. */
  const verge = (at: number): PreviewShows => ({
    ...previewShows(FIXTURE_SITE_PREVIEWS[FIXTURE_CHOICES[at].url], 'theverge.com'),
    of: { at: at + 1, count: FIXTURE_CHOICES.length },
  });
  const SHOWS: Record<AddFeedWorldId, Shows> = {
    'add-idle': { ...base, button: 'Preview', theme: 'dark', kinds: true },
    'add-idle-light': { ...base, button: 'Preview', theme: 'light', kinds: true },
    'add-idle-largest-font': { ...base, button: 'Preview', titleSize: 48, theme: 'dark', kinds: true },
    'add-looking': { ...base, button: 'Looking…', theme: 'dark' },
    'add-preview': { ...base, button: 'Add Kottke', preview: kottke, theme: 'dark' },
    'add-preview-light': { ...base, button: 'Add Kottke', preview: kottke, theme: 'light' },
    'add-preview-untitled': { ...base, button: 'Add Jane Example', preview: previewShows(FIXTURE_PREVIEW_UNTITLED, 'social.example'), theme: 'dark' },
    'add-preview-empty': { ...base, button: 'Add Money Stuff', preview: { ...previewShows(FIXTURE_PREVIEW_EMPTY, 'kill-the-newsletter.example'), articles: ['No posts yet'] }, theme: 'light' },
    'add-preview-largest-font': { ...base, button: 'Add Kottke', preview: kottke, titleSize: 48, theme: 'dark' },
    'add-busy': { ...base, button: 'Adding…', theme: 'dark' },
    'add-site': { ...base, button: 'Add The Verge', preview: verge(0), theme: 'dark' },
    'add-site-light': { ...base, button: 'Add The Verge', preview: verge(0), theme: 'light' },
    'add-site-other': { ...base, button: 'Add The Verge – Reviews', preview: verge(1), theme: 'dark' },
    'add-site-picking': { ...base, button: 'Looking…', preview: verge(0), theme: 'dark' },
    'add-site-failed': { ...base, button: 'Add The Verge', preview: verge(0), error: ERRORS['not-a-feed'], theme: 'light' },
    'add-site-menu': { ...base, button: 'Add The Verge', preview: verge(0), menu: true, theme: 'dark' },
    'add-site-menu-light': { ...base, button: 'Add The Verge', preview: verge(0), menu: true, theme: 'light' },
    'add-choose-links': { ...base, button: 'Preview', groups: GROUPS, theme: 'dark' },
    'add-choose-links-light': { ...base, button: 'Preview', groups: GROUPS, theme: 'light' },
    'add-choose-links-one': { ...base, button: 'Preview', groups: GROUPS.slice(1, 2), theme: 'light' },
    'add-choose-links-largest-font': { ...base, button: 'Preview', groups: GROUPS, titleSize: 48, theme: 'dark' },
    'add-preview-page': { ...base, button: 'Add The Infatuation', preview: previewShows(FIXTURE_PAGE_PREVIEW, 'theinfatuation.com'), theme: 'dark' },
    'add-no-feed': { ...base, button: 'Preview', error: ERRORS['no-feed-found'], theme: 'light' },
    'add-not-a-feed': { ...base, button: 'Preview', error: ERRORS['not-a-feed'], theme: 'dark' },
    'add-unreachable': { ...base, button: 'Preview', error: ERRORS.unreachable, theme: 'light' },
    'add-invalid': { ...base, button: 'Preview', error: ERRORS['invalid-url'], theme: 'dark' },
    'add-limited': { ...base, button: 'Preview', error: ERRORS.limited, theme: 'light' },
    'add-handle-not-found': { ...base, button: 'Preview', error: ERRORS['handle-not-found'], theme: 'dark' },
    'add-site-largest-font': { ...base, button: 'Add The Verge', preview: verge(0), titleSize: 48, theme: 'dark' },
  };

  test.each(ADD_FEED_WORLDS)('$label', async ({ id, spec }) => {
    const shows = SHOWS[id];
    await openSheet(spec);
    sheetOpen(true);
    // The gallery opens a site's menu at once; here it's opened by its feed's name, as a person would.
    if ('siteMenu' in spec) await userEvent.press(screen.getByRole('button', { name: /feeds on this site$/ }));
    expect(within(sheet()).getByRole('heading', { name: 'Add a Feed' })).toHaveStyle({ fontSize: shows.titleSize });
    const field = screen.getByLabelText(FIELD);
    const button = screen.getByRole('button', { name: shows.button });
    // A page's groups (FEED-228): one checkbox each, none ticked, and Preview waits for one.
    const boxes = screen.queryAllByRole('checkbox');
    expect(boxes.map((box) => box.props['aria-label'] ?? box.props.accessibilityLabel)).toEqual(shows.groups);
    for (const box of boxes) expect(box).not.toBeChecked();
    if (shows.groups.length > 0) {
      expect(screen.getByText('This page has no feed. Choose which of its links to follow.')).toBeOnTheScreen();
      expect(button).toBeDisabled();
    } else if (shows.button === 'Adding…' || shows.button === 'Looking…') {
      expect(button).toBeDisabled();
      expect(field).toHaveProp('editable', false);
    } else {
      expect(button).toBeOnTheScreen();
    }
    // A preview (FEED-208): read as the Feed's name and site, then its Articles in order, none of them pressable.
    const preview = screen.queryByTestId('feed-preview');
    if (shows.preview) {
      const read = within(preview!)
        .getAllByLabelText(/./)
        // A site's menu, open, isn't part of the preview's reading (FEED-210).
        .filter((node) => node.props.role !== 'menuitem')
        .map((node) => (node.props['aria-label'] ?? node.props.accessibilityLabel) as string);
      const { of } = shows.preview;
      // One of a site's feeds is heard with which of how many it is (FEED-210).
      expect(read[0]).toBe(`${shows.preview.name}, ${shows.preview.site}${of ? `, ${of.at} of ${of.count} feeds on this site` : ''}`);
      expect(read.slice(1).map((label) => label.split(', ')[0])).toEqual(shows.preview.articles.map((words) => words.split(', ')[0]));
      // Only a site's feed's name is pressed: it opens the site's menu, a tone lighter than the sheet (FEED-210).
      expect(within(preview!).queryAllByRole('button').map((node) => node.props['aria-label'] ?? node.props.accessibilityLabel)).toEqual(of ? [read[0]] : []);
      if (of) expect(jest.mocked(NativeMenu)).toHaveBeenLastCalledWith(expect.objectContaining({ over: 'sheet' }), undefined);
      expect(within(preview!).queryAllByRole('link')).toEqual([]);
      // The preview's field holds what was looked up.
      expect(field).toHaveDisplayValue(/\S/);
    } else {
      expect(preview).not.toBeOnTheScreen();
    }
    const items = screen.queryAllByRole('menuitem');
    if (shows.menu) {
      expect(items).toHaveLength(FIXTURE_CHOICES.length);
      FIXTURE_CHOICES.forEach(({ title }, i) => {
        expect(items[i]).toHaveAccessibleName(title);
        // The feed shown is the one checked, and TalkBack hears it as selected.
        if (i === 0) expect(items[i]).toBeSelected();
        else expect(items[i]).not.toBeSelected();
      });
    } else {
      expect(items).toEqual([]);
    }
    if (shows.error) expect(screen.getByRole('alert')).toHaveTextContent(shows.error);
    else expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
    const choices = screen.queryAllByRole('button', { name: /, theverge\.com$/ });
    expect(choices).toHaveLength(shows.choices);
    // FEE-81: a site's feeds stand on the sheet as soft cards, not outlined. The field is Material's own (D44).
    for (const choice of choices) expect(faceOf(choice)).toMatchObject(depthStyle(shows.theme, 'soft'));
    // One field, for an address or a Handle: it never asks for a name (FEE-96).
    expect(screen.queryByText(/\bname\b/i)).not.toBeOnTheScreen();
    // What it can add, read after the field (FEED-207).
    const kinds = new RegExp(`^(${FIELD}|${KINDS.join('|')})$`);
    expect(screen.queryAllByLabelText(kinds).map((node) => node.props['aria-label'] ?? node.props.accessibilityLabel ?? FIELD)).toEqual(
      shows.kinds ? [FIELD, ...KINDS] : [FIELD],
    );
    // What it can add, a page's groups (FEED-240) and a preview's Articles are each one group of panels, round only at its ends (FEED-238).
    const grouped = shows.groups.length
      ? boxes
      : shows.kinds
      ? KINDS.map((kind) => screen.getByLabelText(kind))
      : shows.preview && id !== 'add-preview-empty'
        ? within(preview!).getAllByLabelText(/./).filter((node) => node.props.role !== 'menuitem').slice(1)
        : [];
    grouped.forEach((row, i) =>
      expect(panelOf(row)).toEqual({ face: depth[shows.theme].soft.face, top: i === 0 ? 20 : 4, bottom: i === grouped.length - 1 ? 20 : 4 }),
    );
    expect(Uniwind.currentTheme).toBe(shows.theme);
  });

  test('the list of what can be added steps aside once something is typed, and comes back when it’s cleared (FEED-207)', async () => {
    const user = userEvent.setup();
    await openSheet({ colorScheme: 'dark' });
    const field = await screen.findByLabelText(FIELD);
    expect(screen.getByLabelText(KINDS[0])).toBeOnTheScreen();
    await user.type(field, '@jane@mastodon.social');
    for (const kind of KINDS) expect(screen.queryByLabelText(kind)).not.toBeOnTheScreen();
    await user.clear(field);
    expect(screen.getByLabelText(KINDS[0])).toBeOnTheScreen();
  });

  test.each([
    ['at the top of All', undefined],
    ["on a Feed's page", 'f1'],
  ])('%s, the floating button opens the sheet (FEED-176)', async (_where, feed) => {
    await open({ colorScheme: 'dark', feeds: 'some', feed });
    await userEvent.press(within(await screen.findByTestId('floating-button')).getByRole('button', { name: 'Add a Feed' }));
    sheetOpen(true);
    expect(within(sheet()).getByRole('heading', { name: 'Add a Feed' })).toBeOnTheScreen();
  });

  describe('the floating button sinks as the sheet rises, and comes back when it closes (FEED-176, Q17)', () => {
    const fab = () => screen.getByTestId('floating-button', { includeHiddenElements: true });
    // How long it takes is floating-button.test.ts's: the transition isn't on the native view under Jest.
    const { drop, scale } = motion.fabSink;
    const sunkLook = { opacity: 0, transform: [{ translateY: drop }, { scale }] };
    const restingLook = { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] };

    test.each([false, true])('with Remove animations %s', async (reduceMotion) => {
      await open({ colorScheme: 'dark', feeds: 'some', reduceMotion });
      const user = userEvent.setup();
      await user.press(await screen.findByRole('button', { name: 'Add a Feed' }));
      sheetOpen(true);
      // Nothing floats over the sheet: out of reach of touch and TalkBack while it's open.
      expect(screen.queryByRole('button', { name: 'Add a Feed' })).not.toBeOnTheScreen();
      expect(fab()).toHaveProp('pointerEvents', 'none');
      expect(fab()).toHaveStyle(sunkLook);

      await act(async () => jest.mocked(NativeSheet).mock.lastCall![0].onClose());
      sheetOpen(false);
      expect(screen.getByRole('button', { name: 'Add a Feed' })).toBeOnTheScreen();
      expect(fab()).toHaveStyle(restingLook);
    });

    test('adding a Feed closes the sheet on its chip, and the button comes back', async () => {
      const user = userEvent.setup();
      await openSheet({ colorScheme: 'dark', feeds: 'some' });
      await user.type(await screen.findByLabelText(FIELD), 'kottke.org');
      await previewThenAdd(user);
      sheetOpen(false);
      expect(await screen.findByRole('tab', { selected: true })).toHaveAccessibleName('Kottke');
      expect(fab()).toHaveStyle(restingLook);
      expect(screen.getByRole('button', { name: 'Add a Feed' })).toBeOnTheScreen();
    });
  });

  test("a site's feed name opens its menu; picking another previews it in place, and Add Feed adds that one (FEED-210)", async () => {
    const user = userEvent.setup();
    const w = await openSheet({ colorScheme: 'dark', feeds: 'some', addFeed: 'site' });
    const name = await screen.findByRole('button', { name: 'The Verge, theverge.com, 1 of 3 feeds on this site' });
    // TalkBack hears what pressing it does.
    expect(name).toHaveProp('accessibilityHint', 'Shows the site’s other feeds');
    await user.press(name);
    await user.press(screen.getByRole('menuitem', { name: 'The Verge – Reviews' }));
    expect(w.feedsLog.looked).toEqual([FIXTURE_CHOICES[1].url]);
    expect(screen.queryAllByRole('menuitem')).toEqual([]);
    expect(await screen.findByRole('button', { name: 'The Verge – Reviews, theverge.com, 2 of 3 feeds on this site' })).toBeOnTheScreen();
    expect(screen.getByLabelText(FIELD)).toHaveDisplayValue('theverge.com');
    await user.press(screen.getByRole('button', { name: 'Add The Verge – Reviews' }));
    expect(w.feedsLog.added).toEqual([FIXTURE_CHOICES[1].url]);
    sheetOpen(false);
  });

  test('picking the feed already shown looks nothing up (FEED-210)', async () => {
    const user = userEvent.setup();
    const w = await openSheet({ colorScheme: 'dark', addFeed: 'site' });
    await user.press(await screen.findByRole('button', { name: /1 of 3 feeds on this site$/ }));
    await user.press(screen.getByRole('menuitem', { name: 'The Verge' }));
    expect(w.feedsLog.looked).toEqual([]);
  });

  test('Preview waits for an address: quiet until there is one, then Forest (FEED-236)', async () => {
    const user = userEvent.setup();
    await openSheet({ colorScheme: 'dark' });
    const preview = await screen.findByRole('button', { name: 'Preview' });
    expect(preview).toBeDisabled();
    expect(faceOf(preview)).toMatchObject(depthStyle('dark', 'soft'));
    await user.type(screen.getByLabelText(FIELD), 'kottke.org');
    expect(preview).toBeEnabled();
    expect(faceOf(preview)).toMatchObject(depthStyle('dark', 'action'));
  });

  test('text that isn’t an address says so and keeps the sheet open, rather than searching (FEE-96)', async () => {
    const user = userEvent.setup();
    const w = await openSheet({ colorScheme: 'dark' });
    await user.type(await screen.findByLabelText(FIELD), 'the verge');
    expect(screen.queryByRole('button', { name: /Find/ })).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByRole('alert')).toHaveTextContent(ERRORS['invalid-url']);
    expect(w.feedsLog.looked).toEqual([]);
    expect(w.feedsLog.added).toEqual([]);
    sheetOpen(true);
    expect(screen.getByLabelText(FIELD)).toHaveDisplayValue('the verge');
  });

  test('Preview shows the Feed found and adds nothing; Add Feed adds the feed it shows, not the text typed (FEED-208)', async () => {
    const user = userEvent.setup();
    const w = await openSheet({ colorScheme: 'dark', feeds: 'some' });
    await user.type(await screen.findByLabelText(FIELD), 'kottke.org');
    await user.press(screen.getByRole('button', { name: 'Preview' }));
    expect(w.feedsLog.looked).toEqual(['kottke.org']);
    expect(w.feedsLog.added).toEqual([]);
    expect(within(screen.getByTestId('feed-preview')).getByLabelText('Kottke, kottke.org')).toBeOnTheScreen();
    sheetOpen(true);
    await user.press(screen.getByRole('button', { name: 'Add Kottke' }));
    expect(w.feedsLog.added).toEqual([FIXTURE_PREVIEW.feedUrl]);
    sheetOpen(false);
    expect(await screen.findByRole('tab', { selected: true })).toHaveAccessibleName('Kottke');
  });

  test('the first Feed, added from the empty state, opens on its chip too', async () => {
    const user = userEvent.setup();
    await openSheet({ colorScheme: 'dark', feeds: 'none' });
    await user.type(await screen.findByLabelText(FIELD), 'kottke.org');
    await previewThenAdd(user);
    sheetOpen(false);
    expect(await screen.findByRole('tab', { selected: true })).toHaveAccessibleName('Kottke');
  });

  test('after a Feed is added, the next opening starts empty', async () => {
    const user = userEvent.setup();
    await openSheet({ colorScheme: 'dark', feeds: 'some' });
    await user.type(await screen.findByLabelText(FIELD), 'kottke.org');
    await previewThenAdd(user);
    sheetOpen(false);
    await user.press(screen.getByRole('button', { name: 'Add a Feed' }));
    expect(screen.getByLabelText(FIELD)).toHaveDisplayValue('');
  });

  test('closing the sheet (Back, a swipe) keeps what was typed for the next time it opens', async () => {
    const user = userEvent.setup();
    const w = await openSheet({ colorScheme: 'dark', feeds: 'some' });
    await user.type(await screen.findByLabelText(FIELD), 'kottke');
    // The native sheet reports every kind of dismissal as onClose.
    await act(async () => jest.mocked(NativeSheet).mock.lastCall![0].onClose());
    sheetOpen(false);
    await user.press(screen.getByRole('button', { name: 'Add a Feed' }));
    expect(screen.getByLabelText(FIELD)).toHaveDisplayValue('kottke');
    expect(w.feedsLog.added).toEqual([]);
  });

  test('a Feed you already follow closes the sheet on its chip, with a quiet note naming it', async () => {
    const toast = jest.spyOn(ToastAndroid, 'show').mockImplementation(() => {});
    const user = userEvent.setup();
    await openSheet({ colorScheme: 'dark', feeds: 'some', addFeed: 'already' });
    await user.type(await screen.findByLabelText(FIELD), 'theverge.com');
    await user.press(screen.getByRole('button', { name: 'Preview' }));
    sheetOpen(false);
    expect(screen.getByRole('tab', { selected: true })).toHaveAccessibleName('The Verge');
    expect(toast).toHaveBeenCalledWith('You already follow The Verge.', ToastAndroid.SHORT);
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
    toast.mockRestore();
  });

  test('a failed preview keeps the sheet open, with the URL kept and nothing added', async () => {
    const user = userEvent.setup();
    const w = await openSheet({ colorScheme: 'dark', addFeed: 'not-a-feed' });
    await user.type(await screen.findByLabelText(FIELD), 'https://example.com/');
    await user.press(screen.getByRole('button', { name: 'Preview' }));
    expect(w.feedsLog.looked).toEqual(['https://example.com/']);
    expect(w.feedsLog.added).toEqual([]);
    sheetOpen(true);
    expect(screen.getByLabelText(FIELD)).toHaveDisplayValue('https://example.com/');
  });
});

describe('previewing before adding (FEED-208)', () => {
  const FIELD = 'Address or Handle';
  const openSheet = async (spec: WorldSpec) => {
    const w = await open(spec);
    await userEvent.press(await screen.findByRole('button', { name: 'Add a Feed' }));
    return w;
  };
  const sheetOpen = (isOpen: boolean) =>
    expect(jest.mocked(NativeSheet)).toHaveBeenLastCalledWith(expect.objectContaining({ open: isOpen }), undefined);
  beforeEach(() => jest.mocked(NativeSheet).mockClear());

  test('editing the field drops the preview, and the button goes back to Preview', async () => {
    const user = userEvent.setup();
    const w = await openSheet({ colorScheme: 'dark', feeds: 'some' });
    await user.type(await screen.findByLabelText(FIELD), 'kottke.org');
    await user.press(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByTestId('feed-preview')).toBeOnTheScreen();
    await user.type(screen.getByLabelText(FIELD), '/feed');
    expect(screen.queryByTestId('feed-preview')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Add Kottke' })).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Preview' })).toBeEnabled();
    expect(w.feedsLog.added).toEqual([]);
  });

  test('pressing Go on the keyboard previews, as the button does', async () => {
    const user = userEvent.setup();
    const w = await openSheet({ colorScheme: 'dark', feeds: 'some' });
    await user.type(await screen.findByLabelText(FIELD), 'kottke.org', { submitEditing: true });
    expect(w.feedsLog.looked).toEqual(['kottke.org']);
    expect(await screen.findByTestId('feed-preview')).toBeOnTheScreen();
  });

  test('closing the sheet keeps what was typed and its preview, for the next time it opens (D33)', async () => {
    const user = userEvent.setup();
    await openSheet({ colorScheme: 'dark', feeds: 'some' });
    await user.type(await screen.findByLabelText(FIELD), 'kottke.org');
    await user.press(screen.getByRole('button', { name: 'Preview' }));
    await act(async () => jest.mocked(NativeSheet).mock.lastCall![0].onClose());
    sheetOpen(false);
    await user.press(screen.getByRole('button', { name: 'Add a Feed' }));
    expect(screen.getByLabelText(FIELD)).toHaveDisplayValue('kottke.org');
    expect(screen.getByRole('button', { name: 'Add Kottke' })).toBeOnTheScreen();
  });

  test('a Feed with no Articles yet says so, and can still be added', async () => {
    const user = userEvent.setup();
    const w = await openSheet({ colorScheme: 'dark', feeds: 'some', addFeed: 'preview-empty' });
    expect(within(screen.getByTestId('feed-preview')).getByText('No posts yet')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Add Money Stuff' }));
    expect(w.feedsLog.added).toEqual([FIXTURE_PREVIEW_EMPTY.feedUrl]);
    sheetOpen(false);
  });

  test('Add Feed stays below the preview, out of its scrolling, so a long preview never hides it (Q16)', async () => {
    await openSheet({ colorScheme: 'dark', addFeed: 'preview', fontScale: 2 });
    const scroller = screen.getByTestId('add-feed-sheet');
    expect(within(scroller).getByTestId('feed-preview')).toBeOnTheScreen();
    expect(within(scroller).queryByRole('button', { name: 'Add Kottke' })).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Add Kottke' })).toBeOnTheScreen();
  });

  test('previewed Articles show when each was published, and an account’s posts their first words', async () => {
    await openSheet({ colorScheme: 'dark', addFeed: 'preview-untitled' });
    const preview = screen.getByTestId('feed-preview');
    const [first] = FIXTURE_PREVIEW_UNTITLED.articles;
    expect(within(preview).getByText(first.text!)).toBeOnTheScreen();
    expect(within(preview).getByText('1 hr ago')).toBeOnTheScreen();
  });
});

describe("following a page by its links (FEED-228)", () => {
  const FIELD = 'Address or Handle';
  const openSheet = async (spec: WorldSpec) => {
    const w = await open(spec);
    await userEvent.press(await screen.findByRole('button', { name: 'Add a Feed' }));
    return w;
  };
  const box = (name: string) => screen.getByRole('checkbox', { name: new RegExp(`^${name}, `) });

  test('ticking groups enables Preview; it previews the page by those groups, and Add Feed adds it by them', async () => {
    const user = userEvent.setup();
    const w = await openSheet({ colorScheme: 'dark', feeds: 'some', addFeed: 'choose-links' });
    const preview = screen.getByRole('button', { name: 'Preview' });
    expect(preview).toBeDisabled();
    await user.press(box('Reviews'));
    await user.press(box('Guides'));
    expect(box('Reviews')).toBeChecked();
    expect(box('Cuisines')).not.toBeChecked();
    await user.press(preview);
    expect(w.feedsLog.chosenLinks).toEqual([['/chicago/reviews/*', '/chicago/guides/*']]);
    expect(await screen.findByTestId('feed-preview')).toBeOnTheScreen();
    expect(screen.queryAllByRole('checkbox')).toEqual([]);
    await user.press(screen.getByRole('button', { name: 'Add The Infatuation' }));
    expect(w.feedsLog.added).toEqual([FIXTURE_PAGE_PREVIEW.feedUrl]);
    expect(w.feedsLog.chosenLinks).toEqual([
      ['/chicago/reviews/*', '/chicago/guides/*'],
      ['/chicago/reviews/*', '/chicago/guides/*'],
    ]);
  });

  test('unticking the last group disables Preview again', async () => {
    const user = userEvent.setup();
    await openSheet({ colorScheme: 'dark', addFeed: 'choose-links' });
    await user.press(box('Reviews'));
    expect(screen.getByRole('button', { name: 'Preview' })).toBeEnabled();
    await user.press(box('Reviews'));
    expect(screen.getByRole('button', { name: 'Preview' })).toBeDisabled();
  });

  test("editing the field drops the page's groups, and Preview looks the new text up", async () => {
    const user = userEvent.setup();
    await openSheet({ colorScheme: 'dark', addFeed: 'choose-links' });
    await user.type(screen.getByLabelText(FIELD), '/x');
    expect(screen.queryAllByRole('checkbox')).toEqual([]);
    expect(screen.getByRole('button', { name: 'Preview' })).toBeEnabled();
  });

  test("a page's preview shows its links' titles, with no dates", async () => {
    await openSheet({ colorScheme: 'dark', addFeed: 'preview-page' });
    const preview = screen.getByTestId('feed-preview');
    expect(within(preview).getByText(FIXTURE_PAGE_PREVIEW.articles[0].title!)).toBeOnTheScreen();
    expect(within(preview).queryByText(/ago$/)).not.toBeOnTheScreen();
  });
});

describe('the floating button: Add a Feed near the top, Back to top far down, New Articles when they wait (FEE-102, FEED-178)', () => {
  const ADD = 'Add a Feed';
  const TOP = 'Back to top';
  const NEW = 'New Articles, back to top';
  /** Where the far-down worlds open, as a restart would. */
  const FAR_DOWN_OFFSET = FAR_DOWN_WORLDS[0].spec.place.listOffset;
  /** Past two window heights: far enough down for Back to top. */
  const FAR = 2 * Dimensions.get('window').height + 1;
  /** Scrolls the list as a finger would: past the header, far down, or back to the top. */
  const scrollList = async (y: number) =>
    fireEvent.scroll(screen.getByTestId('all-list'), {
      nativeEvent: {
        contentOffset: { x: 0, y },
        contentSize: { width: 412, height: 6000 },
        layoutMeasurement: { width: 412, height: 915 },
      },
    });
  const arrive = async () => {
    await act(async () => world!.feeds.arrive());
    await layOutList('all-list');
  };
  const button = (name: string) => within(screen.getByTestId('floating-button')).queryByRole('button', { name });
  /** What the floating button is now: its one TalkBack name. */
  const shown = () => within(screen.getByTestId('floating-button')).getByRole('button').props.accessibilityLabel;
  /** Watches where the list is scrolled to by the app (not a finger): `ys` lists each offset in order. */
  const watchScrolls = () => {
    const spy = jest.spyOn(ScrollView.prototype, 'scrollTo');
    // Only the list on screen, the one scrolled last: an earlier world's list can still be finishing a scroll it was
    // asked for, since Jest never reports a scroll back to it.
    const calls = () => {
      const current = spy.mock.contexts.at(-1);
      return spy.mock.calls.filter((_, i) => spy.mock.contexts[i] === current).map(([to]) => to as { y: number; animated: boolean });
    };
    return { ys: () => calls().map((to) => to.y), calls, restore: () => spy.mockRestore() };
  };
  /** Lets the way back to the top play out. */
  const settle = (ms = 1000) => act(async () => jest.advanceTimersByTime(ms));
  /** Opens a world, scrolled down when it says so, and lets its new Articles arrive. */
  const openAndArrive = async (spec: WorldSpec) => {
    await open(spec);
    await screen.findAllByRole('link');
    if (spec.scrolled) await scrollList(600);
    expect(shown()).toBe(ADD);
    await arrive();
  };

  test('the far-down line is past two screens, and the far-down worlds open beyond it', () => {
    expect(FAR_DOWN_OFFSET).toBeGreaterThan(FAR);
  });

  /** Half the button's height, so its ends are fully round: its 24-point icon grown with the font size (Jest's phone has its own), and 16 around. */
  const roundCorner = (fontScale: number) => (24 * fontScale * Dimensions.get('window').fontScale + 32) / 2;

  // `backing`: the strip behind the status bar, the page's colour at the top and tinted scrolled (FEED-193).
  type Shows = { button: typeof ADD | typeof NEW; theme: 'dark' | 'light'; labelSize: number; backing: 'page' | 'tinted' };
  const SHOWS: Record<NewArticlesWorldId, Shows> = {
    'arrive-scrolled': { button: NEW, theme: 'dark', labelSize: 13, backing: 'tinted' },
    'arrive-scrolled-light': { button: NEW, theme: 'light', labelSize: 13, backing: 'tinted' },
    'arrive-scrolled-largest-font': { button: NEW, theme: 'dark', labelSize: 26, backing: 'tinted' },
    'arrive-scrolled-remove-animations': { button: NEW, theme: 'dark', labelSize: 13, backing: 'tinted' },
    'arrive-top': { button: ADD, theme: 'dark', labelSize: 13, backing: 'page' },
    'arrive-top-remove-animations': { button: ADD, theme: 'dark', labelSize: 13, backing: 'page' },
    'arrive-feed-scrolled': { button: NEW, theme: 'dark', labelSize: 13, backing: 'tinted' },
  };

  test.each(NEW_ARTICLES_WORLDS)('$label', async ({ id, spec }) => {
    const shows = SHOWS[id];
    await openAndArrive(spec);
    // At the top the new Articles are in view; scrolled down they wait above, and the button says so.
    if (shows.button === ADD) {
      // They stream in one at a time (FEED-219), so the newest is last.
      for (const row of FIXTURE_ARRIVED_ROWS) expect(await screen.findByText(row.title)).toBeOnTheScreen();
    }
    expect(shown()).toBe(shows.button);
    expectBacking(shows.theme, shows.backing);
    // There's no other note: the button is the one place that says New Articles (D46, FEED-178).
    expect(screen.getAllByText(/New Articles/, { includeHiddenElements: true })).toHaveLength(1);
    const face = button(shows.button)!;
    // Forest over the rows it floats above (FEED-236): a rounded square as +, with fully round ends as New Articles.
    const corner = shows.button === ADD ? 16 : roundCorner(shows.labelSize / 13);
    expect(faceOf(face)).toMatchObject({ ...depthStyle(shows.theme, 'action'), borderRadius: corner });
    const label = within(screen.getByTestId('floating-button')).getByText('New Articles', { includeHiddenElements: true });
    if (shows.button === NEW) {
      // Says only that there are new Articles, never how many (P7).
      expect(label).toHaveStyle({ fontSize: shows.labelSize });
      expect(label).toHaveProp('className', expect.stringContaining('text-on-action'));
      expect(within(screen.getByTestId('floating-button')).queryByText(/\d/)).not.toBeOnTheScreen();
    }
  });

  type FarShows = { theme: 'dark' | 'light'; fontScale: number };
  const FAR_SHOWS: Record<FarDownWorldId, FarShows> = {
    'far-down': { theme: 'dark', fontScale: 1 },
    'far-down-light': { theme: 'light', fontScale: 1 },
    // Taller with the font size, and still a circle.
    'far-down-largest-font': { theme: 'dark', fontScale: 2 },
  };

  // A world opened far down is where the app opens after a restart, far down a long list (Q4).
  test.each(FAR_DOWN_WORLDS)('$label: the button is Back to top, and the status bar sits on a raised strip', async ({ id, spec }) => {
    await open(spec);
    await screen.findAllByRole('link');
    expect(shown()).toBe(TOP);
    // A Forest circle, so its shape says it's no longer + (FEED-236).
    const { theme, fontScale } = FAR_SHOWS[id];
    const face = () => faceOf(button(TOP)!);
    expect(face()).toMatchObject({ ...depthStyle(theme, 'action'), borderRadius: roundCorner(fontScale) });
    await fireEvent(button(TOP)!, 'pressIn');
    expect(face()).toMatchObject({ ...depthStyle(theme, 'action'), borderRadius: 12 });
    await fireEvent(button(TOP)!, 'pressOut');
    // Rows pass under an opaque strip, a tone off the page, never under the status bar's icons (Q18, FEED-193).
    expectBacking(FAR_SHOWS[id].theme, 'tinted');
  });

  test.each([false, true])(
    'with Remove animations %s, the status bar strip tints once rows pass under it, and loses it at the top',
    async (reduceMotion) => {
      await open({ colorScheme: 'light', feeds: 'long', reduceMotion });
      await screen.findAllByRole('link');
      expectBacking('light', 'page');
      await scrollList(400);
      expectBacking('light', 'tinted');
      await scrollList(0);
      expectBacking('light', 'page');
    },
  );

  test('scrolling past two screens turns + into Back to top; tapping it goes to the top and turns it back', async () => {
    await open({ colorScheme: 'dark', feeds: 'long' });
    await screen.findAllByRole('link');
    expect(shown()).toBe(ADD);
    await scrollList(FAR - 2);
    // Scrolled, but not that far: still Add a Feed.
    expect(shown()).toBe(ADD);
    await scrollList(FAR);
    expect(shown()).toBe(TOP);
    const scrolls = watchScrolls();
    await userEvent.press(button(TOP)!);
    await settle();
    // It scrolls up rather than jumping: from where you are, frame by frame, down to the top (FEED-178).
    const ys = scrolls.ys();
    expect(new Set(ys).size).toBeGreaterThan(5);
    expect(ys.at(-1)).toBe(0);
    ys.slice(1).forEach((y, i) => expect(y).toBeLessThanOrEqual(ys[i]));
    scrolls.restore();
    // The list reports where the scroll ends.
    await scrollList(0);
    expect(shown()).toBe(ADD);
  });

  test('scrolling back up yourself turns it back into Add a Feed', async () => {
    await open({ colorScheme: 'dark', feeds: 'long' });
    await screen.findAllByRole('link');
    await scrollList(FAR);
    expect(shown()).toBe(TOP);
    await scrollList(300);
    expect(shown()).toBe(ADD);
  });

  test('from very far down, it jumps to three screens from the top, then scrolls the rest (FEED-178)', async () => {
    await open({ colorScheme: 'dark', feeds: 'long' });
    await screen.findAllByRole('link');
    await scrollList(20 * Dimensions.get('window').height);
    const scrolls = watchScrolls();
    await userEvent.press(button(TOP)!);
    await settle();
    const ys = scrolls.ys();
    // Never further from the top than three screens: the rest was one jump.
    expect(Math.max(...ys)).toBeLessThanOrEqual(3 * Dimensions.get('window').height);
    expect(new Set(ys).size).toBeGreaterThan(5);
    expect(ys.at(-1)).toBe(0);
    scrolls.restore();
  });

  test('a finger on the list stops the way back to the top where it is (FEED-178)', async () => {
    await open({ colorScheme: 'dark', feeds: 'long' });
    await screen.findAllByRole('link');
    await scrollList(FAR);
    const scrolls = watchScrolls();
    await userEvent.press(button(TOP)!);
    await settle(100);
    await fireEvent(screen.getByTestId('all-list'), 'scrollBeginDrag', {
      nativeEvent: { contentOffset: { x: 0, y: FAR }, contentSize: { width: 412, height: 6000 }, layoutMeasurement: { width: 412, height: 915 } },
    });
    const before = scrolls.ys().length;
    await settle();
    expect(scrolls.ys()).toHaveLength(before);
    expect(scrolls.ys().at(-1)).toBeGreaterThan(0);
    scrolls.restore();
  });

  test('with Remove animations on, Back to top jumps, without scrolling (Q17)', async () => {
    await open({ colorScheme: 'dark', feeds: 'long', reduceMotion: true });
    await screen.findAllByRole('link');
    await scrollList(FAR);
    const scrolls = watchScrolls();
    await userEvent.press(button(TOP)!);
    await settle();
    expect(scrolls.calls()).toEqual([expect.objectContaining({ y: 0, animated: false })]);
    scrolls.restore();
  });

  test('far down, Articles arriving make it New Articles; tapping it goes to the top and the label goes', async () => {
    await open({ colorScheme: 'dark', feeds: 'long', arrivals: 'later' });
    await screen.findAllByRole('link');
    await scrollList(FAR);
    await arrive();
    expect(shown()).toBe(NEW);
    const scrolls = watchScrolls();
    await userEvent.press(button(NEW)!);
    // Cleared at once: what was waiting is what you're going to.
    expect(shown()).not.toBe(NEW);
    await settle();
    expect(scrolls.ys().at(-1)).toBe(0);
    scrolls.restore();
  });

  test('tapping New Articles while scrolled a little goes to the top too', async () => {
    await openAndArrive({ colorScheme: 'dark', feeds: 'busy', arrivals: 'later', scrolled: true });
    const scrolls = watchScrolls();
    await userEvent.press(button(NEW)!);
    expect(shown()).toBe(ADD);
    await settle();
    expect(scrolls.ys().at(-1)).toBe(0);
    scrolls.restore();
  });

  test('scrolling to the top yourself clears New Articles too, and scrolling down again does not bring it back', async () => {
    await open({ colorScheme: 'dark', feeds: 'long', arrivals: 'later' });
    await screen.findAllByRole('link');
    await scrollList(FAR);
    await arrive();
    expect(shown()).toBe(NEW);
    await scrollList(0);
    expect(shown()).toBe(ADD);
    // What arrived is in view now: far down again, it's only Back to top.
    await scrollList(FAR);
    expect(shown()).toBe(TOP);
  });

  test("switching chips while far down shows no New Articles: another chip's Articles are a new list", async () => {
    await open({ colorScheme: 'dark', feeds: 'long' });
    await screen.findAllByRole('link');
    await scrollList(FAR);
    await userEvent.press(screen.getByRole('tab', { name: 'Calm Notes' }));
    await layOutList('all-list');
    expect(shown()).not.toBe(NEW);
  });

  test('a first load, filling an empty screen far down, shows no New Articles', async () => {
    await open({ colorScheme: 'dark', feeds: 'long', place: { listOffset: FAR_DOWN_OFFSET, articleOffset: 0 } });
    expect(await screen.findAllByRole('link')).not.toHaveLength(0);
    expect(shown()).toBe(TOP);
  });
});

describe('the "Updated" line changes with the rows, never ahead (FEE-103)', () => {
  /**
   * Pulling down, and when its results reach the screen: after the pull answers, or before it. They open
   * looking exactly like All (and the gallery would play their arrival at once), so they live here, not in
   * the catalog's gallery.
   */
  const PULL_WORLDS = [
    { id: 'pull-results-late', label: 'A pull whose results arrive after it answers', spec: { colorScheme: 'dark', feeds: 'busy', arrivals: 'later', pull: 'late' } },
    { id: 'pull-results-early', label: 'A pull whose results arrive before it answers', spec: { colorScheme: 'dark', feeds: 'busy', arrivals: 'later', pull: 'early' } },
  ] as const satisfies readonly CatalogWorld[];
  type PullWorldId = (typeof PULL_WORLDS)[number]['id'];
  const NEW_TITLE = FIXTURE_ARRIVED_ROWS[0].title;
  const pull = async () => {
    const control = screen.getByTestId('all-list').props.refreshControl;
    await act(async () => control.props.onRefresh());
  };
  /** The line, as TalkBack hears it: one line, though it's drawn in parts (FEE-104). */
  const line = () => screen.getByTestId('updated-line');

  test('a background fetch: "Updating…" while its rows stream in, "Updated just now" with the last (FEED-219, FEED-221)', async () => {
    await open({ colorScheme: 'dark', feeds: 'busy', arrivals: 'later' });
    await screen.findAllByRole('link');
    expect(line()).toHaveAccessibleName('Updated 5 min ago');
    await act(async () => world!.feeds.arrive());
    await layOutList('all-list');
    // The older is in; the newest, last to stream in, isn't yet, and the line says they're coming (FEED-221).
    expect(screen.getByText(FIXTURE_ARRIVED_ROWS[1].title)).toBeOnTheScreen();
    expect(screen.queryByText(NEW_TITLE)).not.toBeOnTheScreen();
    expect(line()).toHaveAccessibleName('Updating…');
    expect(await screen.findByText(NEW_TITLE)).toBeOnTheScreen();
    expect(line()).toHaveAccessibleName('Updated just now');
  });

  type Shows = {
    /** The line right after the pull answers. */
    answered: string;
    /** Whether the pull's newest Article is on screen then. */
    rowsWhenAnswered: boolean;
    /** Whether the pull's spinner still turns then. */
    spinning: boolean;
  };
  const SHOWS: Record<PullWorldId, Shows> = {
    // The pull answered first: "Updating…" holds, never showing the old time, until its results are in.
    'pull-results-late': { answered: 'Updating…', rowsWhenAnswered: false, spinning: true },
    // The results came first and are streaming in (FEED-219): the spinner stops, and the line says "Updating…" until
    // the newest is in (FEED-221).
    'pull-results-early': { answered: 'Updating…', rowsWhenAnswered: false, spinning: false },
  };

  test.each(PULL_WORLDS)('$label', async ({ id, spec }) => {
    const shows = SHOWS[id];
    await open(spec);
    await screen.findAllByRole('link');
    expect(line()).toHaveAccessibleName('Updated 5 min ago');
    await pull();
    await layOutList('all-list');
    expect(line()).toHaveAccessibleName(shows.answered);
    expect(screen.queryByText(NEW_TITLE) !== null).toBe(shows.rowsWhenAnswered);
    expect(screen.getByTestId('all-list').props.refreshControl.props.refreshing).toBe(shows.spinning);
    if (!shows.rowsWhenAnswered) {
      await act(async () => world!.feeds.arrive());
      await layOutList('all-list');
      expect(await screen.findByText(NEW_TITLE)).toBeOnTheScreen();
      expect(line()).toHaveAccessibleName('Updated just now');
      expect(screen.getByTestId('all-list').props.refreshControl.props.refreshing).toBe(false);
    }
    // Never a count, only when (P7, D20).
    expect(line()).not.toHaveAccessibleName(/\d+ (new|Articles)/);
  });

  test('a pull that fetched nothing new ends at once, the line back to its time', async () => {
    await open({ colorScheme: 'dark', feeds: 'some' });
    await screen.findAllByRole('link');
    await pull();
    expect(line()).toHaveAccessibleName('Updated 5 min ago');
    expect(screen.getByTestId('all-list').props.refreshControl.props.refreshing).toBe(false);
  });
});

describe('the "Updated" line moves only where it changes (FEE-104)', () => {
  test('it is drawn in two parts: "Updated" stays, only the time changes, and TalkBack hears one line', async () => {
    // With Remove animations, new Articles arrive at once, with no "Updating…" between (FEED-221): only the time changes.
    await open({ colorScheme: 'dark', feeds: 'busy', arrivals: 'later', reduceMotion: true });
    await screen.findAllByRole('link');
    const line = screen.getByTestId('updated-line');
    const still = within(line).getByText('Updated');
    expect(within(line).getByText('5 min ago')).toBeOnTheScreen();
    await act(async () => world!.feeds.arrive());
    expect(within(screen.getByTestId('updated-line')).getByText('just now')).toBeOnTheScreen();
    expect(within(screen.getByTestId('updated-line')).getByText('Updated')).toBe(still);
    expect(within(screen.getByTestId('updated-line')).queryByText('5 min ago')).not.toBeOnTheScreen();
    expect(screen.getByTestId('updated-line')).toHaveAccessibleName('Updated just now');
  });

  test('a minute passing changes only the line: the Feeds screen around it does not render again (FEE-106)', async () => {
    jest.useFakeTimers();
    try {
      world = createWorld({ colorScheme: 'dark', feeds: 'some' });
      let time = FIXTURE_NOW;
      world.environment.now = () => time;
      // Only the Feeds screen reads the pull, so its reads count the screen's renders.
      const read = world.feeds.useRefresh;
      let screenRenders = 0;
      world.feeds.useRefresh = () => {
        screenRenders += 1;
        return read();
      };
      await renderWorld(world);
      await layOutList('all-list');
      await screen.findAllByRole('link');
      expect(screen.getByTestId('updated-line')).toHaveAccessibleName('Updated 5 min ago');

      const before = screenRenders;
      time += 60_000;
      await act(async () => jest.advanceTimersByTime(60_000));
      expect(screen.getByTestId('updated-line')).toHaveAccessibleName('Updated 6 min ago');
      expect(screenRenders).toBe(before);
    } finally {
      jest.useRealTimers();
    }
  });

  test('while updating, the line is the one word "Updating…"', async () => {
    await open({ colorScheme: 'light', feeds: 'some', refreshing: true });
    await screen.findAllByRole('link');
    expect(within(screen.getByTestId('updated-line')).getByText('Updating…')).toBeOnTheScreen();
    expect(screen.getByTestId('updated-line')).toHaveAccessibleName('Updating…');
  });
});

describe('at the top, a batch streams in one Article at a time (FEED-219)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const { apart, within: inAll } = motion.rowsStream;
  /** The batch's titles, newest first, as the list shows them. */
  const BATCH = FIXTURE_MANY_ARRIVED_ROWS.map((row) => row.title);
  /** The batch's titles on screen, newest first. */
  const batchListed = () => BATCH.filter((title) => screen.queryByText(title) !== null);
  const line = () => screen.getByTestId('updated-line');
  /** The pulsing dot beside the line while a stream runs (FEED-221): drawn, but hidden from TalkBack. */
  const dot = () => screen.queryByTestId('live-dot', { includeHiddenElements: true });
  const arrive = async () => {
    await act(async () => world!.feeds.arrive());
    await layOutList('all-list');
  };
  /** Lets `ms` pass in small steps, as a stream schedules each release after the last renders. */
  const wait = async (ms: number, each?: () => void) => {
    for (let passed = 0; passed < ms; passed += 50) {
      await act(async () => jest.advanceTimersByTime(50));
      each?.();
    }
  };
  const openAt = async (spec: WorldSpec) => {
    await open(spec);
    await screen.findAllByRole('link');
  };
  /** Scrolls the list as a finger would. */
  const scrollTo = async (y: number) => {
    const nativeEvent = { contentOffset: { x: 0, y }, contentSize: { width: 412, height: 6000 }, layoutMeasurement: { width: 412, height: 915 } };
    await act(async () => fireEvent.scroll(screen.getByTestId('all-list'), { nativeEvent }));
    await layOutList('all-list');
  };

  type Shows = { streams: boolean };
  const SHOWS: Record<StreamWorldId, Shows> = {
    'arrive-top-many': { streams: true },
    'arrive-feed-top-many': { streams: true },
    'arrive-top-many-remove-animations': { streams: false },
  };

  test.each(STREAM_WORLDS)('$label', async ({ id, spec }) => {
    await openAt(spec);
    expect(line()).toHaveAccessibleName('Updated 5 min ago');
    expect(dot()).toBeNull();
    await arrive();
    if (SHOWS[id].streams) {
      // The oldest is in at once; each later one lands on top of it, so the newest is last.
      const seen: string[][] = [batchListed()];
      expect(seen[0]).toEqual([BATCH.at(-1)]);
      // While they stream in, the line says so, with the dot beside it (FEED-221); TalkBack hears only the words.
      expect(line()).toHaveAccessibleName('Updating…');
      expect(dot()).not.toBeNull();
      // A big batch is all in within a few seconds, one Article at a time, and the line says "Updating…" until then.
      await wait(inAll + apart, () => {
        const now = batchListed();
        if (now.length !== seen.at(-1)!.length) seen.push(now);
        if (now.length < BATCH.length) {
          expect(line()).toHaveAccessibleName('Updating…');
          expect(dot()).not.toBeNull();
        }
      });
      seen.forEach((titles, i) => expect(titles).toEqual(BATCH.slice(BATCH.length - 1 - i)));
      expect(seen).toHaveLength(BATCH.length);
    }
    // In the end, the whole batch on top, newest first, and the line catches up, its dot gone.
    expect(batchListed()).toEqual(BATCH);
    expect(line()).toHaveAccessibleName('Updated just now');
    expect(dot()).toBeNull();
    // Nothing waits above: you're at the top.
    expect(within(screen.getByTestId('floating-button')).getByRole('button')).toHaveAccessibleName('Add a Feed');
  });

  test("choosing a chip mid-stream shows its list at once: a stream never carries over", async () => {
    await openAt(STREAM_WORLDS[0].spec);
    await arrive();
    await userEvent.press(screen.getByRole('tab', { name: 'The Verge' }));
    await layOutList('all-list');
    await wait(1000);
    expect(batchListed()).toEqual(BATCH);
    expect(dot()).toBeNull();
    expect(line()).toHaveAccessibleName('Updated just now');
  });

  test('scrolling away mid-stream lets the rest in at once, above you, and the button says New Articles', async () => {
    await openAt(STREAM_WORLDS[0].spec);
    await arrive();
    await wait(apart);
    expect(batchListed().length).toBeGreaterThan(1);
    expect(batchListed().length).toBeLessThan(BATCH.length);
    await scrollTo(600);
    expect(within(screen.getByTestId('floating-button')).getByRole('button')).toHaveAccessibleName('New Articles, back to top');
    // Nothing is arriving in view any more: the line says when, without the dot.
    await wait(500);
    expect(dot()).toBeNull();
    expect(line()).toHaveAccessibleName('Updated just now');
    // Nothing more streams: back at the top, the whole batch is there at once.
    await scrollTo(0);
    expect(batchListed()).toEqual(BATCH);
  });
});

describe('your place comes back after Android closes the app (FEE-130, Q4)', () => {
  const ARTICLE = FIXTURE_ROWS[0];
  const list = () => screen.getByTestId('all-list');

  test('Feeds opens on the chip and list position you left', async () => {
    await open({ colorScheme: 'dark', feeds: 'some', place: { feed: 'f1', listOffset: 600, articleOffset: 0 } });
    expect(await screen.findByRole('tab', { name: 'The Verge', selected: true })).toBeOnTheScreen();
    // Legend List hands its starting place to the scroll view, so the list opens there on its first frame.
    expect(list().props.contentOffset).toEqual({ x: 0, y: 600 });
  });

  test('the Article you were reading opens again over Feeds, at your place, and Back goes to Feeds', async () => {
    await open({ colorScheme: 'dark', feeds: 'some', place: { article: ARTICLE.id, listOffset: 0, articleOffset: 900 } });
    expect(await screen.findByRole('heading', { name: ARTICLE.title })).toBeOnTheScreen();
    expect(screen.getByTestId('reading-scroll').props.contentOffset).toEqual({ x: 0, y: 900 });
    await act(async () => router.back());
    expect(await screen.findByRole('heading', { name: 'Feeds' })).toBeOnTheScreen();
  });

  test('your place waits for the Article itself, not the grey shapes before it (FEED-240)', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    let arrive: () => void = () => {};
    const world = createWorld({ colorScheme: 'dark', section: 'article', place: { article: ARTICLE.id, listOffset: 0, articleOffset: 200 } });
    const feeds = {
      ...world.feeds,
      useArticle: (id: string): ArticleView => {
        const real = world.feeds.useArticle(id);
        const [arrived, setArrived] = useState(false);
        arrive = () => setArrived(true);
        return arrived ? real : { status: 'loading' };
      },
    };
    await renderWorld({ ...world, feeds });
    const grows = (height: number) => act(async () => fireEvent(screen.getByTestId('reading-scroll'), 'contentSizeChange', 412, height));
    await screen.findByTestId('reading-scroll');
    // Tall enough for the place, but too short to scroll: going there now would lose it.
    await grows(600);
    const toPlace = { y: 200, animated: false };
    expect(scrollTo).not.toHaveBeenCalledWith(toPlace);
    await act(async () => arrive());
    await screen.findByRole('heading', { name: ARTICLE.title });
    await grows(3000);
    expect(scrollTo).toHaveBeenCalledWith(toPlace);
    scrollTo.mockRestore();
    world.dispose();
  });

  test('a chip that is no longer yours opens All (Q25)', async () => {
    await open({ colorScheme: 'dark', feeds: 'some', place: { feed: 'gone', listOffset: 0, articleOffset: 0 } });
    expect(await screen.findByRole('tab', { name: 'All', selected: true })).toBeOnTheScreen();
  });

  test('an Article that is gone falls back to Feeds, calmly', async () => {
    await open({ colorScheme: 'dark', feeds: 'some', article: 'missing', place: { article: 'gone', listOffset: 0, articleOffset: 0 } });
    expect(await screen.findByRole('heading', { name: 'Feeds' })).toBeOnTheScreen();
    expect(screen.queryByText('This Article isn’t available.')).not.toBeOnTheScreen();
  });

  test('garbage on the phone opens All at the top (Q25)', async () => {
    await open({ colorScheme: 'dark', feeds: 'some', place: '{"feed": 42, "listOffset": "far"' });
    expect(await screen.findByRole('tab', { name: 'All', selected: true })).toBeOnTheScreen();
    expect(list().props.contentOffset?.y ?? 0).toBe(0);
  });

  test('where you are is written when the app leaves the screen, and not before (Q21)', async () => {
    // The test setup's AppState is a mock that remembers its listeners: this world's are the ones added from here.
    const calls = jest.mocked(AppState.addEventListener).mock.calls;
    const before = calls.length;
    await open({ colorScheme: 'dark', feeds: 'some' });
    const emitAppState = (state: string) =>
      calls.slice(before).forEach(([event, listener]) => event === 'change' && (listener as (state: string) => void)(state));
    await userEvent.press(await screen.findByRole('tab', { name: 'The Verge' }));
    await act(async () => fireEvent.scroll(list(), { nativeEvent: { contentOffset: { x: 0, y: 400 }, contentSize: { height: 2000, width: 412 }, layoutMeasurement: { height: 915, width: 412 } } }));
    expect(world!.place.writes).toBe(0);
    await act(async () => emitAppState('background'));
    expect(JSON.parse(world!.place.read()!)).toEqual({ feed: 'f1', listOffset: 400, articleOffset: 0 });
  });
});

// FEED-190: the list kept its place across a chip switch, so All opened scrolled to wherever the old chip's top row
// sits in All, often weeks down. A newly chosen chip's rows start at their top.
describe('choosing another chip starts its rows at the top (FEED-190)', () => {
  const list = () => screen.getByTestId('all-list');
  const scrollTo = (y: number) =>
    act(async () =>
      fireEvent.scroll(list(), {
        nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 412, height: 2000 }, layoutMeasurement: { width: 412, height: 915 } },
      }),
    );

  test.each([
    ['with the shared axis', false],
    ['with Remove animations on (Q17)', true],
  ])('a Feed scrolled down, then All: All is at its top, %s', async (_, reduceMotion) => {
    await open({ colorScheme: 'dark', feeds: 'some', reduceMotion, place: { feed: 'f1', listOffset: 0, articleOffset: 0 } });
    await screen.findByRole('tab', { name: 'The Verge', selected: true });
    await scrollTo(300);
    const spy = jest.spyOn(ScrollView.prototype, 'scrollTo');
    await userEvent.press(screen.getByRole('tab', { name: 'All' }));
    await act(async () => jest.advanceTimersByTime(1000));
    expect(screen.getByRole('tab', { name: 'All', selected: true })).toBeOnTheScreen();
    expect(spy.mock.calls.map(([to]) => (to as { y: number }).y).at(-1)).toBe(0);
    spy.mockRestore();
  });

  test('the same chip, with new rows, keeps your place (D46)', async () => {
    await open({ colorScheme: 'dark', feeds: 'some', place: { feed: 'f1', listOffset: 0, articleOffset: 0 } });
    await screen.findByRole('tab', { name: 'The Verge', selected: true });
    await scrollTo(300);
    const spy = jest.spyOn(ScrollView.prototype, 'scrollTo');
    await userEvent.press(screen.getByRole('tab', { name: 'The Verge' }));
    await act(async () => jest.advanceTimersByTime(1000));
    expect(spy.mock.calls.map(([to]) => (to as { y: number }).y)).not.toContain(0);
    spy.mockRestore();
  });
});

describe('on a Feed, chips change place only when you arrive (FEE-154, Q1); on All, at once (FEE-157)', () => {
  const VERGE_FIRST = ['All', 'The Verge', 'Calm Notes', 'Daring Fireball'];
  const REVERSED = ['All', 'Daring Fireball', 'Calm Notes', 'The Verge'];
  /** The chips on screen are these, in this order, by the names TalkBack hears. */
  const expectChips = async (expected: string[]) => {
    await screen.findByRole('tab', { name: 'All' });
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(expected.length);
    expected.forEach((name, i) => expect(tabs[i]).toHaveAccessibleName(name));
  };
  /** The AppState listeners added since `before`: this world's (the test setup's mock remembers them). */
  const appState = (before: number) => (state: string) =>
    jest
      .mocked(AppState.addEventListener)
      .mock.calls.slice(before)
      .forEach(([event, listener]) => event === 'change' && (listener as (state: string) => void)(state));
  const openWatching = async (spec: WorldSpec) => {
    const before = jest.mocked(AppState.addEventListener).mock.calls.length;
    const w = await open(spec);
    return { w, emit: appState(before) };
  };

  /** Calm Notes chosen: on a Feed, the order on screen is held. */
  const ON_A_FEED = { colorScheme: 'dark', feeds: 'some', feed: 'f2' } as const;

  test('on a Feed, a new server order leaves the chips where they are', async () => {
    const { w } = await openWatching(ON_A_FEED);
    await expectChips(VERGE_FIRST);
    await act(async () => w.feeds.reorder());
    await expectChips(VERGE_FIRST);
  });

  test('on All, a new server order shows at once', async () => {
    const { w } = await openWatching({ colorScheme: 'dark', feeds: 'some' });
    await expectChips(VERGE_FIRST);
    await act(async () => w.feeds.reorder());
    await expectChips(REVERSED);
  });

  test('choosing All takes the server’s current order', async () => {
    const { w } = await openWatching(ON_A_FEED);
    await act(async () => w.feeds.reorder());
    await userEvent.press(await screen.findByRole('tab', { name: 'All' }));
    await expectChips(REVERSED);
  });

  test('coming back from the background applies the server’s current order', async () => {
    const { w, emit } = await openWatching(ON_A_FEED);
    await act(async () => w.feeds.reorder());
    await act(async () => emit('background'));
    await expectChips(VERGE_FIRST);
    await act(async () => emit('active'));
    await expectChips(REVERSED);
  });

  test('a cold open shows the server’s current order', async () => {
    world = createWorld({ colorScheme: 'dark', feeds: 'some' });
    world.feeds.reorder();
    await renderWorld(world);
    await expectChips(REVERSED);
  });

  test('removing a Feed takes its chip away and shows All, in the server’s current order', async () => {
    const { w } = await openWatching(ON_A_FEED);
    await act(async () => w.feeds.reorder());
    await userEvent.longPress(await screen.findByRole('tab', { name: 'The Verge' }));
    await userEvent.press(screen.getByRole('button', { name: 'Remove The Verge' }));
    await userEvent.press(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }));
    await expectChips(['All', 'Daring Fireball', 'Calm Notes']);
  });

  test('an added Feed’s chip joins at the end, and the others stay put', async () => {
    const user = userEvent.setup();
    const { w } = await openWatching(ON_A_FEED);
    await act(async () => w.feeds.reorder());
    await user.press(await screen.findByRole('button', { name: 'Add a Feed' }));
    await user.type(await screen.findByLabelText('Address or Handle'), 'kottke.org');
    await user.press(screen.getByRole('button', { name: 'Preview' }));
    await user.press(await screen.findByRole('button', { name: 'Add Kottke' }));
    expect(await screen.findByRole('tab', { selected: true })).toHaveAccessibleName('Kottke');
    await expectChips([...VERGE_FIRST, 'Kottke']);
  });

  test('moving between chips follows the order on screen', async () => {
    const { w } = await openWatching(ON_A_FEED);
    await act(async () => w.feeds.reorder());
    await userEvent.press(await screen.findByRole('tab', { name: 'Daring Fireball' }));
    // Daring Fireball is fourth on screen (All is 0), though the server now puts it first.
    expect(screen.getByTestId('chip-switch').props.index).toBe(3);
  });
});

describe('a Return lights its chip (FEE-157)', () => {
  type Shows = {
    /** The chips after All, in order, as TalkBack hears them. */
    chips: string[];
    /** The chips whose label shows at full strength (lit); the chosen one is on Gold instead. */
    lit: string[];
    chosen: string;
    theme: 'dark' | 'light';
  };
  const DF_BACK = ['Daring Fireball, new post', 'The Verge', 'Calm Notes'];
  const SHOWS: Record<ReturnWorldId, Shows> = {
    'return-dark': { chips: DF_BACK, lit: ['Daring Fireball'], chosen: 'All', theme: 'dark' },
    'return-light': { chips: DF_BACK, lit: ['Daring Fireball'], chosen: 'All', theme: 'light' },
    // With the failing badge it says both (D52).
    'return-failing': { chips: ['The Verge, new post, not updating', 'Calm Notes', 'Daring Fireball'], lit: ['The Verge'], chosen: 'All', theme: 'dark' },
    // Chosen beats lit: Midnight on Gold.
    'return-chosen': { chips: DF_BACK, lit: [], chosen: 'Daring Fireball, new post', theme: 'dark' },
    'returns-several': {
      chips: ['Six Colors, new post', 'Daring Fireball, new post', 'The Verge - Full RSS for subscribers | The Verge', 'Calm Notes', 'Farnam Street', 'Stratechery', 'MacStories', 'Kottke'],
      lit: ['Six Colors', 'Daring Fireball'],
      chosen: 'All',
      theme: 'dark',
    },
    'return-largest-font': { chips: DF_BACK, lit: ['Daring Fireball'], chosen: 'All', theme: 'dark' },
    'return-remove-animations': { chips: DF_BACK, lit: ['Daring Fireball'], chosen: 'All', theme: 'dark' },
  };
  /** A chip's label, by the Feed's name as it shows (its name may say more: ", new post"). */
  const label = (name: string) => within(screen.getByRole('tab', { name: new RegExp(`^${name}`) })).getByText(name);

  test.each(RETURN_WORLDS)('$label', async ({ id, spec }) => {
    const shows = SHOWS[id];
    await open(spec);
    await screen.findByRole('tab', { name: 'All' });
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(shows.chips.length + 1);
    ['All', ...shows.chips].forEach((name, i) => expect(tabs[i]).toHaveAccessibleName(name));
    expect(screen.getByRole('tab', { selected: true })).toHaveAccessibleName(shows.chosen);
    const theme = themes[shows.theme];
    for (const name of shows.lit) expect(label(name)).toHaveStyle({ color: theme.text });
    // Every other Feed's label stays quiet, and no Return adds a mark, a count or Gold (D5, P7).
    const quiet = ['Calm Notes'].filter((name) => !shows.lit.includes(name));
    for (const name of quiet) expect(label(name)).toHaveStyle({ color: theme.textMuted });
    if (id === 'return-chosen') expect(label('Daring Fireball')).toHaveStyle({ color: ON_CHOSEN.text });
  });

  test('reading a post from the Return quiets its chip at once; on a Feed, it keeps its place', async () => {
    const w = await open({ colorScheme: 'dark', feeds: 'some', returned: ['f3'], feed: 'f2' });
    expect(await screen.findByRole('tab', { name: 'Daring Fireball, new post' })).toBeOnTheScreen();
    await act(async () => w.feeds.setReturned([]));
    const tabs = screen.getAllByRole('tab');
    ['All', 'Daring Fireball', 'The Verge', 'Calm Notes'].forEach((name, i) => expect(tabs[i]).toHaveAccessibleName(name));
    expect(label('Daring Fireball')).toHaveStyle({ color: themes.dark.textMuted });
  });

  test('on All, a Return arriving takes its chip to the front, lit, and lifts it for the move', async () => {
    const w = await open({ colorScheme: 'dark', feeds: 'some' });
    await screen.findByRole('tab', { name: 'Daring Fireball' });
    await act(async () => w.feeds.setReturned(['f3']));
    const tabs = screen.getAllByRole('tab');
    ['All', 'Daring Fireball, new post', 'The Verge', 'Calm Notes'].forEach((name, i) => expect(tabs[i]).toHaveAccessibleName(name));
    expect(faceOf(tabs[1])).toMatchObject(depthStyle('dark', 'raised'));
    expect(screen.getByTestId('chip-slot-f3').props.layout).toBeDefined();
  });

  test('with Remove animations on, chips change place and tone at once, with nothing lifted (Q17)', async () => {
    const w = await open({ colorScheme: 'dark', feeds: 'some', reduceMotion: true });
    await screen.findByRole('tab', { name: 'Daring Fireball' });
    await act(async () => w.feeds.setReturned(['f3']));
    const chip = screen.getByRole('tab', { name: 'Daring Fireball, new post' });
    expect(screen.getAllByRole('tab')[1]).toBe(chip);
    expect(faceOf(chip)).toMatchObject(depthStyle('dark', 'tonal'));
    expect(screen.getByTestId('chip-slot-f3').props.layout).toBeUndefined();
  });
});

describe('a Feed that stops updating shows a badge on its chip (FEE-126)', () => {
  type Shows = {
    /** The failing Feed's chip, as TalkBack hears it. */
    chipName: string;
    badge: boolean;
    selected: boolean;
    /** Its page's notice (FEE-127): whether it offers Open site, and Try again's state (FEE-128); null when there's none. */
    notice: { openSite: boolean; tryAgain: 'idle' | 'busy' } | null;
    /** Its page has no Articles: the empty line sits under the notice. */
    empty: boolean;
  };
  const BADGED = 'The Verge, not updating';
  const SINCE = `Not updating since ${publishedDate(FIXTURE_NOW - 25 * 3_600_000)}`;
  const NOT_A_FEED = 'There’s no feed at this address any more.';
  const SHOWS: Record<NotUpdatingWorldId, Shows> = {
    'not-updating': { chipName: BADGED, badge: true, selected: false, notice: null, empty: false },
    'not-updating-light': { chipName: BADGED, badge: true, selected: false, notice: null, empty: false },
    // Failing for under a day says nothing, anywhere: a passing blip never alarms.
    'not-updating-recent': { chipName: 'The Verge', badge: false, selected: false, notice: null, empty: false },
    'not-updating-chosen': { chipName: BADGED, badge: true, selected: true, notice: { openSite: true, tryAgain: 'idle' }, empty: false },
    'not-updating-page-light': { chipName: BADGED, badge: true, selected: true, notice: { openSite: true, tryAgain: 'idle' }, empty: false },
    'not-updating-page-no-site': { chipName: BADGED, badge: true, selected: true, notice: { openSite: false, tryAgain: 'idle' }, empty: false },
    'not-updating-page-empty': { chipName: 'Farnam Street, not updating', badge: true, selected: true, notice: { openSite: true, tryAgain: 'idle' }, empty: true },
    'not-updating-page-largest-font': { chipName: BADGED, badge: true, selected: true, notice: { openSite: true, tryAgain: 'idle' }, empty: false },
    'not-updating-largest-font': { chipName: BADGED, badge: true, selected: false, notice: null, empty: false },
    // Try again (FEE-128): while it runs, it says so and can't be tapped twice.
    'not-updating-trying': { chipName: BADGED, badge: true, selected: true, notice: { openSite: true, tryAgain: 'busy' }, empty: false },
    'not-updating-try-fails': { chipName: BADGED, badge: true, selected: true, notice: { openSite: true, tryAgain: 'idle' }, empty: false },
    'not-updating-try-works': { chipName: BADGED, badge: true, selected: true, notice: { openSite: true, tryAgain: 'idle' }, empty: false },
  };
  const verge = (name: string) => screen.getByRole('tab', { name });

  /** The fixes offered, in order. */
  const fixes = () => screen.getAllByRole('button', { name: /^(New address|Try again|Trying again…|Open site)$/ }).map((node) => node.props['aria-label'] ?? node.props.accessibilityLabel);

  test.each(NOT_UPDATING_WORLDS)('$label', async ({ id, spec }) => {
    const shows = SHOWS[id];
    await open(spec);
    if (!shows.empty) await screen.findAllByRole('link');
    expect(await screen.findByRole('tab', { name: shows.chipName, selected: shows.selected })).toBeOnTheScreen();
    expect(screen.queryAllByTestId('not-updating-badge')).toHaveLength(shows.badge ? 1 : 0);
    // Nothing about it in All's rows (Q7): only the chip, and the Feed's own page, say so.
    if (!shows.notice) {
      expect(screen.queryByText(/Not updating/)).not.toBeOnTheScreen();
      return;
    }
    expect(screen.getByText(SINCE)).toBeOnTheScreen();
    expect(screen.getByText(NOT_A_FEED)).toBeOnTheScreen();
    expect(screen.queryAllByRole('button', { name: 'Open site' })).toHaveLength(shows.notice.openSite ? 1 : 0);
    // New address, always there (FEE-129).
    expect(screen.getByRole('button', { name: 'New address' })).toBeOnTheScreen();
    // A dead address needs a new one, so that fix leads (D85); Try again is always there (FEE-128).
    expect(fixes()).toEqual(['New address', shows.notice.tryAgain === 'busy' ? 'Trying again…' : 'Try again', ...(shows.notice.openSite ? ['Open site'] : [])]);
    if (shows.notice.tryAgain === 'busy') expect(screen.getByRole('button', { name: 'Trying again…', busy: true, disabled: true })).toBeOnTheScreen();
    else expect(screen.getByRole('button', { name: 'Try again', busy: false, disabled: false })).toBeOnTheScreen();
    // One Remove, last, never a second one from the empty line (Q32).
    expect(screen.getAllByRole('button', { name: /^Remove / })).toHaveLength(1);
    // Its Articles stay, below the notice (Q7, Q36); with none, the empty line does.
    if (shows.empty) expect(screen.getByText(/^No Articles from .+ yet\.$/)).toBeOnTheScreen();
    else expect(screen.getAllByRole('link').length).toBeGreaterThan(0);
  });

  test('Try again, while it runs, is busy and not tappable twice (FEE-128)', async () => {
    await open({ colorScheme: 'dark', feeds: 'some', failing: 'day', feed: 'f1', tryAgain: 'busy' });
    await userEvent.press(await screen.findByRole('button', { name: 'Trying again…', busy: true, disabled: true }));
    expect(world!.feedsLog.triedAgain).toEqual([]);
    // The notice holds still meanwhile: same reason, same fixes.
    expect(screen.getByText(NOT_A_FEED)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Open site', disabled: false })).toBeOnTheScreen();
  });

  test('Try again that fails keeps the notice and the badge, with its reason updated (FEE-128)', async () => {
    await open({ colorScheme: 'dark', feeds: 'some', failing: 'day', feed: 'f1' });
    await userEvent.press(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('The site couldn’t be reached.')).toBeOnTheScreen();
    expect(world!.feedsLog.triedAgain).toEqual(['f1']);
    expect(screen.queryByText(NOT_A_FEED)).not.toBeOnTheScreen();
    expect(screen.getByText(SINCE)).toBeOnTheScreen();
    expect(screen.getByTestId('not-updating-badge')).toBeOnTheScreen();
    // Ready to try again, which leads once the address isn't known to be dead (D54, D85).
    expect(fixes()).toEqual(['Try again', 'New address', 'Open site']);
    expect(screen.getByRole('button', { name: 'Try again', disabled: false })).toBeOnTheScreen();
  });

  test('Try again that works takes the notice and the badge away at once; the Articles stay (FEE-128)', async () => {
    await open({ colorScheme: 'dark', feeds: 'some', failing: 'day', feed: 'f1', tryAgain: 'works' });
    await userEvent.press(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('tab', { name: 'The Verge', selected: true })).toBeOnTheScreen();
    expect(screen.queryByText(/Not updating/)).not.toBeOnTheScreen();
    expect(screen.queryByTestId('not-updating-badge')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Try again/ })).not.toBeOnTheScreen();
    expect(screen.getAllByRole('link').length).toBeGreaterThan(0);
  });

  test('Open site opens the Feed\'s site in the browser (Q8)', async () => {
    await open({ colorScheme: 'dark', feeds: 'some', failing: 'day', feed: 'f1' });
    await userEvent.press(await screen.findByRole('button', { name: 'Open site' }));
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://www.theverge.com');
  });

  test('Remove on the notice asks first, then shows All (Q32, D43)', async () => {
    await open({ colorScheme: 'dark', feeds: 'some', failing: 'day', feed: 'f1' });
    await userEvent.press(await screen.findByRole('button', { name: 'Remove The Verge' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Remove The Verge?' });
    expect(within(dialog).getByText('Its Articles go too.')).toBeOnTheScreen();
    await userEvent.press(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByRole('tab', { name: 'All', selected: true })).toBeOnTheScreen();
  });

  test('a badged chip still opens its Feed, and its long-press Remove still works', async () => {
    await open({ colorScheme: 'dark', feeds: 'some', failing: 'day' });
    await screen.findAllByRole('link');
    await userEvent.press(verge(BADGED));
    expect(await screen.findByRole('tab', { name: BADGED, selected: true })).toBeOnTheScreen();
    expect(verge(BADGED).props.accessibilityActions).toContainEqual({ name: 'remove', label: 'Remove The Verge' });
  });

  test('when the Feed starts working again, the badge goes by itself', async () => {
    await open({ colorScheme: 'dark', feeds: 'some', failing: 'day' });
    await screen.findAllByRole('link');
    await act(async () => world!.feeds.recover());
    expect(verge('The Verge')).toBeOnTheScreen();
    expect(screen.queryByTestId('not-updating-badge')).not.toBeOnTheScreen();
  });
});

describe('New address, from a not-updating Feed’s page (FEE-129)', () => {
  const FIELD = 'Address or Handle';
  const HEADING = 'New address for The Verge';
  const openSheet = async (spec: WorldSpec) => {
    const w = await open({ feeds: 'some', failing: 'day', feed: 'f1', ...spec });
    await userEvent.press(await screen.findByRole('button', { name: 'New address' }));
    return w;
  };
  const sheetOpen = (isOpen: boolean) =>
    expect(jest.mocked(NativeSheet)).toHaveBeenLastCalledWith(expect.objectContaining({ open: isOpen }), undefined);
  beforeEach(() => jest.mocked(NativeSheet).mockClear());
  type Shows = { button: 'Preview' | 'Use this address' | 'Moving…'; typed: string; preview: boolean; error: string | null; choices: number; titleSize: number };
  const base = { button: 'Preview', typed: '', preview: false, error: null, choices: 0, titleSize: 24 } as const;
  const SHOWS: Record<NewAddressWorldId, Shows> = {
    'new-address': base,
    'new-address-light': base,
    // The feed found at the new address, to check before moving (FEED-211); what's typed is the new address, never the old (Q9).
    'new-address-preview': { ...base, button: 'Use this address', typed: 'kottke.org', preview: true },
    'new-address-busy': { ...base, button: 'Moving…' },
    'new-address-choose': { ...base, choices: FIXTURE_CHOICES.length },
    'new-address-not-a-feed': { ...base, error: 'That address isn’t an RSS, Atom or JSON feed. Try the site’s feed address.' },
    'new-address-already': base,
    'new-address-largest-font': { ...base, choices: FIXTURE_CHOICES.length, titleSize: 48 },
  };

  test.each(NEW_ADDRESS_WORLDS)('$label', async ({ id, spec }) => {
    const shows = SHOWS[id];
    await openSheet(spec);
    sheetOpen(true);
    expect(screen.getByRole('heading', { name: HEADING })).toHaveStyle({ fontSize: shows.titleSize });
    expect(screen.getByText('Its name and Articles stay.')).toBeOnTheScreen();
    // It starts empty, with nothing that could read as the old address (Q9).
    const field = screen.getByLabelText(FIELD);
    expect(field).toHaveDisplayValue(shows.typed);
    expect(field.props.placeholder).toBeUndefined();
    const button = screen.getByRole('button', { name: shows.button });
    if (shows.button === 'Moving…') expect(button).toBeDisabled();
    if (shows.preview) expect(within(screen.getByTestId('feed-preview')).getByLabelText(`${FIXTURE_PREVIEW.title}, kottke.org`)).toBeOnTheScreen();
    else expect(screen.queryByTestId('feed-preview')).not.toBeOnTheScreen();
    if (shows.error) expect(screen.getByRole('alert')).toHaveTextContent(shows.error);
    else expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
    expect(screen.queryAllByRole('button', { name: /, theverge\.com$/ })).toHaveLength(shows.choices);
    // It suggests nothing, so it doesn't list what Add a Feed can add (FEED-207).
    expect(screen.queryByText('You can add')).not.toBeOnTheScreen();
  });

  test('Preview shows the feed found and moves nothing; Use this address moves the Feed to the feed previewed (FEED-211)', async () => {
    const user = userEvent.setup();
    const w = await openSheet({ colorScheme: 'dark' });
    await user.type(screen.getByLabelText(FIELD), 'kottke.org');
    await user.press(screen.getByRole('button', { name: 'Preview' }));
    expect(w.feedsLog.looked).toEqual(['kottke.org']);
    expect(await screen.findByTestId('feed-preview')).toBeOnTheScreen();
    expect(w.feedsLog.moved).toEqual([]);
    await user.press(screen.getByRole('button', { name: 'Use this address' }));
    // The feed the preview found, never the text typed.
    expect(w.feedsLog.moved).toEqual([{ id: 'f1', url: FIXTURE_PREVIEW.feedUrl }]);
    sheetOpen(false);
    expect(await screen.findByRole('tab', { name: 'The Verge', selected: true })).toBeOnTheScreen();
    expect(screen.queryByText(/Not updating/)).not.toBeOnTheScreen();
    expect(screen.queryByTestId('not-updating-badge')).not.toBeOnTheScreen();
    expect(screen.getAllByRole('link').length).toBeGreaterThan(0);
  });

  test('choosing one of a site’s feeds gives the Feed that address', async () => {
    const user = userEvent.setup();
    const w = await openSheet({ colorScheme: 'dark', newAddress: 'choose' });
    const [first] = FIXTURE_CHOICES;
    await user.press(screen.getByRole('button', { name: `${first.title}, theverge.com` }));
    expect(w.feedsLog.moved).toEqual([{ id: 'f1', url: first.url }]);
  });

  test('an address another Feed uses says so quietly and opens that Feed; this one is unchanged (T22)', async () => {
    const toast = jest.spyOn(ToastAndroid, 'show').mockImplementation(() => {});
    const user = userEvent.setup();
    await openSheet({ colorScheme: 'dark', newAddress: 'already' });
    await user.type(screen.getByLabelText(FIELD), 'calmnotes.example');
    await user.press(screen.getByRole('button', { name: 'Preview' }));
    expect(toast).toHaveBeenCalledWith('You already follow Calm Notes.', ToastAndroid.SHORT);
    sheetOpen(false);
    expect(await screen.findByRole('tab', { name: 'Calm Notes', selected: true })).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'The Verge, not updating' })).toBeOnTheScreen();
    toast.mockRestore();
  });

  test('a failed address keeps the sheet open with what was typed', async () => {
    const user = userEvent.setup();
    await openSheet({ colorScheme: 'dark', newAddress: 'not-a-feed' });
    await user.type(screen.getByLabelText(FIELD), 'example.com');
    await user.press(screen.getByRole('button', { name: 'Preview' }));
    sheetOpen(true);
    expect(screen.getByLabelText(FIELD)).toHaveDisplayValue('example.com');
    expect(screen.getByText(/Not updating since/)).toBeOnTheScreen();
  });

  test('Back keeps what was typed for the next opening (D33), and sends nothing', async () => {
    const user = userEvent.setup();
    const w = await openSheet({ colorScheme: 'dark' });
    await user.type(screen.getByLabelText(FIELD), 'theverge');
    await act(async () => jest.mocked(NativeSheet).mock.lastCall![0].onClose());
    sheetOpen(false);
    await user.press(screen.getByRole('button', { name: 'New address' }));
    expect(screen.getByLabelText(FIELD)).toHaveDisplayValue('theverge');
    expect(w.feedsLog.moved).toEqual([]);
  });

  test('text that isn’t an address says so and sends nothing (FEE-96)', async () => {
    const user = userEvent.setup();
    const w = await openSheet({ colorScheme: 'dark' });
    await user.type(screen.getByLabelText(FIELD), 'the verge');
    await user.press(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter an address or a Handle, like theverge.com or @jane@mastodon.social.');
    expect(w.feedsLog.moved).toEqual([]);
  });
});

describe('offline, the app says so quietly and recovers by itself (FEE-32)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const line = () => screen.getByTestId('updated-line');
  const openAll = async () => {
    await open({ colorScheme: 'dark', feeds: 'some' });
    await screen.findAllByRole('link');
  };
  const network = async (state: 'online' | 'offline', wait = 0) => {
    await act(async () => world!.feeds.setNetwork(state));
    if (wait) await act(async () => jest.advanceTimersByTime(wait));
  };

  test('switching from Wi-Fi to cellular, a drop of a second or two, says nothing', async () => {
    await openAll();
    await network('offline', 1500);
    await network('online', 1500);
    await act(async () => jest.advanceTimersByTime(5000));
    expect(line()).toHaveAccessibleName('Updated 5 min ago');
  });

  test('in airplane mode the line says Offline, TalkBack hears it once, and it goes when the connection returns', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    // The test setup's mock remembers earlier worlds' announcements.
    announce.mockClear();
    await openAll();
    await network('offline', 3000);
    expect(line()).toHaveAccessibleName('Offline · updated 5 min ago');
    // What's on screen stays readable (Q5).
    expect(screen.getAllByRole('link').length).toBeGreaterThan(0);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith('Offline');
    await network('online');
    expect(line()).toHaveAccessibleName('Updated 5 min ago');
    announce.mockRestore();
  });

  test('a slow network, still connected, says nothing', async () => {
    await openAll();
    await act(async () => jest.advanceTimersByTime(10_000));
    expect(line()).toHaveAccessibleName('Updated 5 min ago');
  });

  test('pulling down while offline asks for nothing and leaves no spinner', async () => {
    await openAll();
    await network('offline', 3000);
    const control = screen.getByTestId('all-list').props.refreshControl;
    await act(async () => control.props.onRefresh());
    expect(world!.feedsLog.refreshes).toBe(0);
    expect(screen.getByTestId('all-list').props.refreshControl.props.refreshing).toBe(false);
    expect(line()).toHaveAccessibleName('Offline · updated 5 min ago');
  });

  test('a pull under way when the connection drops stops spinning, and the line says Offline', async () => {
    await open({ colorScheme: 'dark', feeds: 'some', refreshing: true });
    await screen.findAllByRole('link');
    await network('offline', 3000);
    expect(screen.getByTestId('all-list').props.refreshControl.props.refreshing).toBe(false);
    expect(line()).toHaveAccessibleName('Offline · updated 5 min ago');
  });
});

describe('the Reading view', () => {
  type Shows = {
    /** None for an untitled Article: the page starts with its text (FEED-180). */
    heading: string | null;
    body: string | null;
    omittedLines: number;
    /** Code blocks drawn as code (FEE-149). */
    code: number;
    /** Posts from other sites, each saying where it's from (FEE-151). */
    posts: number;
    /** Videos to play in place, each a poster until it's tapped (FEE-150). */
    videos: number;
    titleSize: number;
    theme: 'dark' | 'light';
    /** The quiet line about the page, for a summary-only Article (FEE-25). */
    note: string | null;
    /** Who wrote it, between the Subtitle and the meta (FEE-41). */
    byline: string | null;
    openButton: boolean;
    leadImage: boolean;
    /** Each image's shape, top to bottom, as width over height: its own when known, else 16:9 (FEE-166). */
    images: readonly number[];
    /** The Feed name, a link to that Feed (FEE-47); null when there's no Article. */
    feed: string | null;
    /** Still on its way: the text's shape, in grey (FEED-240). */
    waiting?: true;
  };
  const ARTICLE = FIXTURE_ARTICLE.title;
  const CALM = FIXTURE_EXTRACTING_ARTICLE.title;
  const SUBTITLE = FIXTURE_EXTRACTING_ARTICLE.subtitle!;
  const MISSING = 'This Article isn’t available.';
  const BRINGING = 'Bringing in the full Article from its page…';
  const UNREAD = 'This Article couldn’t be brought in from its page.';
  const OFFLINE_READING = 'You’re offline. This Article will load when you’re back online.';
  // An Article's headline is Literata 30 (D6); "not available" is the app speaking, in the interface's title.
  // Every Article with a link ends with Open original; the fallback offers it as its main action instead.
  const WIDE = 2040 / 1360;
  const UNSIZED = 16 / 9;
  const full = {
    omittedLines: 0,
    code: 0,
    posts: 0,
    videos: 0,
    titleSize: 30,
    note: null,
    openButton: true,
    leadImage: false,
    byline: 'By Terrence O’Brien',
    images: [WIDE],
  } as const;
  const shapes = { ...full, heading: ARTICLE, body: 'Talks resume next year.', feed: 'The Verge', images: [320 / 480, 480 / 320, 200 / 1000, UNSIZED] } as const;
  const fallback = {
    heading: CALM,
    body: SUBTITLE,
    omittedLines: 0,
    code: 0,
    posts: 0,
    videos: 0,
    titleSize: 30,
    note: UNREAD,
    openButton: true,
    leadImage: true,
    byline: null,
    images: [UNSIZED],
  } as const;
  const untitled = {
    ...full,
    heading: null,
    body: UNTITLED_TEXT,
    byline: null,
    leadImage: true,
    images: [UNSIZED],
    feed: FIXTURE_UNTITLED_ARTICLE.feedTitle,
  } as const;
  const SHOWS: Record<ReadingWorldId, Shows> = {
    'reading-dark': { ...full, heading: ARTICLE, body: 'Talks resume next year.', theme: 'dark', feed: 'The Verge' },
    'reading-light': { ...full, heading: ARTICLE, body: 'Talks resume next year.', theme: 'light', feed: 'The Verge' },
    'reading-no-lead-image': { ...full, heading: ARTICLE, body: 'Talks resume next year.', theme: 'dark', feed: 'The Verge', images: [] },
    'reading-image-shapes': { ...shapes, theme: 'dark' },
    'reading-image-shapes-light': { ...shapes, theme: 'light' },
    'reading-image-shapes-largest-font': { ...shapes, titleSize: 60, theme: 'dark' },
    'reading-long-feed-name': { ...full, heading: ARTICLE, body: 'Talks resume next year.', theme: 'light', feed: 'The Verge - Full RSS for subscribers | The Verge' },
    'reading-several-authors': {
      ...full,
      heading: ARTICLE,
      body: 'Talks resume next year.',
      byline: 'By Terrence O’Brien, Emma Roth and 2 others',
      theme: 'dark',
      feed: 'The Verge',
    },
    'reading-no-author': { ...full, heading: ARTICLE, body: 'Talks resume next year.', byline: null, theme: 'light', feed: 'The Verge' },
    'reading-code': { ...full, heading: ARTICLE, body: 'Wrap what changes in a ViewTransition:', code: 3, theme: 'dark', feed: 'The Verge' },
    'reading-code-light': { ...full, heading: ARTICLE, body: 'Wrap what changes in a ViewTransition:', code: 3, theme: 'light', feed: 'The Verge' },
    'reading-code-largest-font': { ...full, heading: ARTICLE, body: 'Wrap what changes in a ViewTransition:', code: 3, titleSize: 60, theme: 'dark', feed: 'The Verge' },
    'reading-posts': { ...full, heading: ARTICLE, body: 'Others followed within the hour.', posts: 3, theme: 'dark', feed: 'The Verge' },
    'reading-posts-light': { ...full, heading: ARTICLE, body: 'Others followed within the hour.', posts: 3, theme: 'light', feed: 'The Verge' },
    'reading-posts-largest-font': { ...full, heading: ARTICLE, body: 'Others followed within the hour.', posts: 3, titleSize: 60, theme: 'dark', feed: 'The Verge' },
    'reading-videos': { ...full, heading: ARTICLE, body: 'It plays a sandstorm:', videos: 6, theme: 'dark', feed: 'The Verge' },
    'reading-videos-light': { ...full, heading: ARTICLE, body: 'It plays a sandstorm:', videos: 6, theme: 'light', feed: 'The Verge' },
    'reading-videos-largest-font': { ...full, heading: ARTICLE, body: 'It plays a sandstorm:', videos: 6, titleSize: 60, theme: 'dark', feed: 'The Verge' },
    'reading-omitted': { ...full, heading: ARTICLE, body: 'And how the prices compare:', omittedLines: 2, theme: 'dark', feed: 'The Verge' },
    'reading-missing': { ...full, heading: MISSING, body: null, titleSize: 24, openButton: false, byline: null, theme: 'dark', feed: null, images: [] },
    'reading-extracting': { ...full, heading: CALM, body: SUBTITLE, note: BRINGING, byline: null, theme: 'dark', feed: 'Calm Notes', images: [] },
    'reading-unextracted': { ...fallback, theme: 'dark', feed: 'Calm Notes' },
    'reading-unextracted-no-image': { ...fallback, leadImage: false, theme: 'dark', feed: 'Calm Notes', images: [] },
    'reading-unextracted-light': { ...fallback, theme: 'light', feed: 'Calm Notes' },
    'reading-unextracted-largest-font': { ...fallback, titleSize: 60, theme: 'dark', feed: 'Calm Notes' },
    'reading-largest-font': { ...full, heading: ARTICLE, body: 'Talks resume next year.', titleSize: 60, theme: 'dark', feed: 'The Verge' },
        // Opening, before the Article arrives: only the headline the list had, ready for the page to fade in with (FEE-48, FEE-114).
    'reading-opening': {
      heading: ARTICLE,
      body: null,
      omittedLines: 0,
      code: 0,
      posts: 0,
      videos: 0,
      titleSize: 30,
      theme: 'dark',
      note: null,
      byline: null,
      openButton: false,
      leadImage: false,
      images: [],
      feed: null,
      waiting: true,
    },
    // Opened from a link, with no row to take a headline from: the headline's shape too (FEED-240).
    'reading-linked': {
      heading: null,
      body: null,
      omittedLines: 0,
      code: 0,
      posts: 0,
      videos: 0,
      titleSize: 30,
      theme: 'light',
      note: null,
      byline: null,
      openButton: false,
      leadImage: false,
      images: [],
      feed: null,
      waiting: true,
    },
    // Offline before the text arrived (FEE-32): the headline, and a calm line instead of an endless wait.
    'reading-offline-opening': {
      heading: ARTICLE,
      body: null,
      omittedLines: 0,
      code: 0,
      posts: 0,
      videos: 0,
      titleSize: 30,
      theme: 'dark',
      note: OFFLINE_READING,
      byline: null,
      openButton: false,
      leadImage: false,
      images: [],
      feed: null,
    },
    // Its Feed is gone: the name stays, as plain text, with nowhere to link (T23).
    // An untitled post (FEED-180): no headline, its photo, then its words, with a link, and Open original.
    'reading-untitled': { ...untitled, theme: 'dark' },
    'reading-untitled-light': { ...untitled, theme: 'light' },
    'reading-untitled-largest-font': { ...untitled, theme: 'dark' },
  };


  test.each(READING_WORLDS)('$label', async ({ id, spec }) => {
    const shows = SHOWS[id];
    await open(spec);
    if (shows.waiting) expect(await screen.findByRole('progressbar', { name: 'Loading the Article' })).toBeOnTheScreen();
    if (shows.heading === null) {
      if (shows.body) expect(await screen.findByText(shows.body)).toBeOnTheScreen();
      expect(screen.queryAllByRole('heading')).toHaveLength(0);
    } else expect(await screen.findByRole('heading', { name: shows.heading })).toHaveStyle({ fontSize: shows.titleSize });
    if (shows.body) expect(screen.getByText(shows.body)).toBeOnTheScreen();
    if (!shows.waiting) expect(screen.queryByRole('progressbar')).not.toBeOnTheScreen();
    expect(screen.queryAllByText(/isn’t shown here\./)).toHaveLength(shows.omittedLines);
    expect(screen.queryAllByTestId('block-code')).toHaveLength(shows.code);
    expect(screen.queryAllByTestId('block-post')).toHaveLength(shows.posts);
    expect(screen.queryAllByTestId('block-video')).toHaveLength(shows.videos);
    if (shows.note) expect(screen.getByText(shows.note)).toBeOnTheScreen();
    else expect(screen.queryByText(new RegExp(`${BRINGING}|${UNREAD}`))).not.toBeOnTheScreen();
    expect(screen.queryAllByRole('button', { name: 'Open original' })).toHaveLength(shows.openButton ? 1 : 0);
    if (shows.feed) expect(screen.getByRole('link', { name: `${shows.feed}, open its Articles` })).toBeOnTheScreen();
    else expect(screen.queryByRole('link', { name: /open its Articles$/ })).not.toBeOnTheScreen();
    // Save and Done are gone (FEE-95): the page offers only the Article and Open original.
    expect(screen.queryAllByRole('button', { name: /^(Save|Done)$/ })).toHaveLength(0);
    if (shows.byline) expect(screen.getByText(shows.byline)).toBeOnTheScreen();
    else expect(screen.queryByText(/^By /)).not.toBeOnTheScreen();
    // The fallback draws only the lead image, when there is one.
    if (shows.note === UNREAD) expect(screen.queryAllByTestId('block-image')).toHaveLength(shows.leadImage ? 1 : 0);
    const ratios = screen.queryAllByTestId('block-image').map((image) => StyleSheet.flatten(image.props.style).aspectRatio as number);
    expect(ratios).toHaveLength(shows.images.length);
    shows.images.forEach((ratio, i) => expect(ratios[i]).toBeCloseTo(ratio));
    // As a style: expo-image ignores rounding classes (FEED-235).
    for (const image of screen.queryAllByTestId('block-image')) expect(image).toHaveStyle({ borderRadius: PICTURE_CORNER });
    expect(Uniwind.currentTheme).toBe(shows.theme);
  });

  // FEE-149: code is set in JetBrains Mono, each token coloured by the role its source gave it, from feedPad's palette.
  test.each(['dark', 'light'] as const)('in %s, code reads as code: its own font, its roles in the theme\'s colours', async (colorScheme) => {
    await open({ colorScheme, section: 'article', article: 'code' });
    await screen.findByRole('heading', { name: ARTICLE });
    const colours = codeThemes[colorScheme];
    expect(screen.getAllByText('const')[0]).toHaveStyle({ color: colours.keyword });
    expect(screen.getAllByText('useRef')[0]).toHaveStyle({ color: colours.function });
    expect(screen.getAllByText("'react'")[0]).toHaveStyle({ color: colours.string });
    expect(screen.getAllByText('// ...')[0]).toHaveStyle({ color: colours.comment, fontStyle: 'italic' });
    const [first] = screen.getAllByTestId('block-code');
    expect(within(first!).getByLabelText(/^Code: const ref = useRef\(null\);/)).toHaveStyle({ fontFamily: 'JetBrainsMono', color: colours.text });
  });

  test("a long line scrolls sideways inside its block, under a fade that says there's more", async () => {
    await open({ colorScheme: 'dark', section: 'article', article: 'code' });
    await screen.findByRole('heading', { name: ARTICLE });
    const [first] = screen.getAllByTestId('block-code');
    expect(within(first!).getByTestId('code-scroll').props.horizontal).toBe(true);
    expect(within(first!).getByTestId('code-fade')).toBeOnTheScreen();
  });

  test('plain code, from a source that highlights nothing, keeps every line in the text colour', async () => {
    await open({ colorScheme: 'light', section: 'article', article: 'code' });
    await screen.findByRole('heading', { name: ARTICLE });
    expect(screen.getByLabelText(/^Code: ❯ defaults read -g AppleHighlightColor/)).toHaveStyle({ color: codeThemes.light.text });
  });

  // FEE-151: a post from another site reads in place, and says quietly whose it is, where, and the way there.
  test("an X post names its author and handle on X, and its source line opens the post", async () => {
    const user = userEvent.setup();
    await open({ colorScheme: 'dark', section: 'article', article: 'posts' });
    await screen.findByRole('heading', { name: ARTICLE });
    expect(screen.getByText('The Golden Age is now.')).toBeOnTheScreen();
    expect(screen.getByText('Vice President JD Vance')).toHaveStyle({ fontFamily: 'InstrumentSans' });
    expect(screen.getByText('@VP on X')).toBeOnTheScreen();
    await user.press(screen.getByRole('link', { name: 'Vice President JD Vance, @VP, view on X' }));
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://x.com/VP/status/2123553176574132612');
  });

  test("a post without an author line, and an Instagram post with no words, still say where they're from", async () => {
    await open({ colorScheme: 'light', section: 'article', article: 'posts' });
    await screen.findByRole('heading', { name: ARTICLE });
    expect(screen.getByRole('link', { name: 'View on X' })).toBeOnTheScreen();
    expect(screen.getByText('A post on Instagram')).toBeOnTheScreen();
    expect(screen.getByRole('link', { name: 'View on Instagram' })).toBeOnTheScreen();
  });

  // FEE-150: a video is a poster until it's tapped; then it plays in place, one at a time.
  describe('videos play in place (FEE-150)', () => {
    const openVideos = async () => {
      await open({ colorScheme: 'dark', section: 'article', article: 'videos' });
      await screen.findByRole('heading', { name: ARTICLE });
    };

    test('nothing plays or loads a player until a poster is tapped', async () => {
      await openVideos();
      expect(screen.getByRole('button', { name: 'Play video, from YouTube' })).toBeOnTheScreen();
      expect(screen.getAllByRole('button', { name: 'Play video' })).toHaveLength(2);
      expect(screen.getAllByRole('button', { name: 'Play video, from Vimeo' })).toHaveLength(2);
      expect(screen.getByRole('button', { name: 'Play video, from TikTok' })).toBeOnTheScreen();
      expect(screen.queryByTestId('video-webview')).not.toBeOnTheScreen();
      expect(screen.queryByTestId('video-file')).not.toBeOnTheScreen();
    });

    test("a video's poster is its thumbnail, or a file's own poster; a Vimeo one without, and TikTok, show a plain card", async () => {
      await openVideos();
      expect(screen.getAllByTestId('video-poster-image').map((poster) => poster.props.source[0].uri)).toEqual([RUNWAY_PHOTO, RUNWAY_PHOTO, RUNWAY_PHOTO]);
    });

    test("tapping TikTok's poster plays it in TikTok's own player, in place, in a square frame (FEED-222)", async () => {
      const user = userEvent.setup();
      await openVideos();
      expect(screen.getByText('Video on TikTok')).toBeOnTheScreen();
      expect(StyleSheet.flatten(screen.getByTestId('video-frame-tiktok').props.style).aspectRatio).toBe(1);
      await user.press(screen.getByRole('button', { name: 'Play video, from TikTok' }));
      const player = screen.getByTestId('video-webview');
      expect(player.props.source.uri).toBe('https://www.tiktok.com/player/v1/7718494003909381389?autoplay=1&description=0&music_info=0&rel=0');
      expect(player.props).toMatchObject({ incognito: true, thirdPartyCookiesEnabled: false, setSupportMultipleWindows: false });
    });

    test("TikTok's WebView loads only its player: TikTok's other pages open in the browser (FEED-222)", async () => {
      const user = userEvent.setup();
      await openVideos();
      await user.press(screen.getByRole('button', { name: 'Play video, from TikTok' }));
      const guard = screen.getByTestId('video-webview').props.onShouldStartLoadWithRequest;
      expect(guard({ url: 'https://www.tiktok.com/player/v1/7718494003909381389?autoplay=1' })).toBe(true);
      expect(guard({ url: 'https://www.tiktok.com/@someone/video/7718494003909381389' })).toBe(false);
      expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://www.tiktok.com/@someone/video/7718494003909381389');
      expect(guard({ url: 'https://www.tiktok.com.evil.example/player/v1/1' })).toBe(false);
    });

    test("tapping YouTube's poster plays it in YouTube's no-cookie player, in place", async () => {
      const user = userEvent.setup();
      await openVideos();
      await user.press(screen.getByRole('button', { name: 'Play video, from YouTube' }));
      const player = screen.getByTestId('video-webview');
      expect(player.props.source.uri).toBe('https://www.youtube-nocookie.com/embed/tfOgKEYbdV8?autoplay=1&playsinline=1&rel=0');
      expect(player.props).toMatchObject({ incognito: true, thirdPartyCookiesEnabled: false, setSupportMultipleWindows: false });
    });

    test("the player's WebView loads only YouTube's and Vimeo's players: any other page opens in the browser", async () => {
      const user = userEvent.setup();
      await openVideos();
      await user.press(screen.getByRole('button', { name: 'Play video, from YouTube' }));
      const guard = screen.getByTestId('video-webview').props.onShouldStartLoadWithRequest;
      expect(guard({ url: 'https://www.youtube-nocookie.com/embed/tfOgKEYbdV8?autoplay=1' })).toBe(true);
      expect(guard({ url: 'https://www.youtube.com/watch?v=tfOgKEYbdV8' })).toBe(false);
      expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://www.youtube.com/watch?v=tfOgKEYbdV8');
      expect(guard({ url: 'https://www.youtube-nocookie.com.evil.example/x' })).toBe(false);
      expect(guard({ url: 'javascript:alert(1)' })).toBe(false);
    });

    test("a video file plays in Android's own player, its frame never taller than it is wide", async () => {
      const user = userEvent.setup();
      await openVideos();
      expect(StyleSheet.flatten(screen.getAllByTestId('video-frame-file')[0].props.style).aspectRatio).toBe(1);
      await user.press(screen.getAllByRole('button', { name: 'Play video' })[0]);
      expect(screen.getByTestId('video-file').props.source).toMatch(/^https:\/\/storage\.ghost\.io\/.+\/sandstorm\.mp4$/);
    });

    test('starting one video puts the one playing back to its poster', async () => {
      const user = userEvent.setup();
      await openVideos();
      await user.press(screen.getByRole('button', { name: 'Play video, from YouTube' }));
      expect(screen.getByTestId('video-webview')).toBeOnTheScreen();
      await user.press(screen.getAllByRole('button', { name: 'Play video' })[0]);
      expect(screen.queryByTestId('video-webview')).not.toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Play video, from YouTube' })).toBeOnTheScreen();
      expect(screen.getByTestId('video-file')).toBeOnTheScreen();
    });
  });

  test("the Feed name opens Feeds with that Feed chosen (FEE-47)", async () => {
    const user = userEvent.setup();
    await open({ colorScheme: 'dark', feeds: 'some' }, `/article/${FIXTURE_ROWS[0].id}`);
    await user.press(await screen.findByRole('link', { name: 'The Verge, open its Articles' }));
    expect(await screen.findByRole('tab', { name: 'The Verge', selected: true })).toBeOnTheScreen();
    expect(screen.queryByRole('heading', { name: ARTICLE })).not.toBeOnTheScreen();
  });

  /** Every text on screen, in the order TalkBack reaches it. */
  const readingOrder = () => screen.getAllByText(/.+/).map((node) => node.props.children).filter((text) => typeof text === 'string');

  test('reads in order: headline, Subtitle, byline, Feed, date, then the text (P13, Q15, FEE-41)', async () => {
    await open({ colorScheme: 'dark', section: 'article' });
    await screen.findByRole('heading', { name: ARTICLE });
    const order = readingOrder();
    const at = (text: string) => order.indexOf(text);
    expect(at(ARTICLE)).toBeLessThan(at(FIXTURE_ARTICLE.subtitle!));
    expect(at(FIXTURE_ARTICLE.subtitle!)).toBeLessThan(at('By Terrence O’Brien'));
    expect(at('By Terrence O’Brien')).toBeLessThan(at(FIXTURE_ARTICLE.feedTitle));
    expect(at(FIXTURE_ARTICLE.feedTitle)).toBeLessThan(at('Talks resume next year.'));
  });

  test("the Article is set for reading: Literata for its own words, the app's meta in Instrument Sans (D6)", async () => {
    await open({ colorScheme: 'dark', section: 'article' });
    expect(await screen.findByRole('heading', { name: ARTICLE })).toHaveStyle({ fontFamily: 'Literata', fontWeight: '600' });
    expect(screen.getByText(FIXTURE_ARTICLE.subtitle!)).toHaveStyle({ fontFamily: 'Literata', fontSize: 20 });
    expect(screen.getByRole('heading', { name: 'What was on the table' })).toHaveStyle({ fontFamily: 'Literata', fontSize: 22 });
    expect(screen.getByText(FIXTURE_ARTICLE.feedTitle)).toHaveStyle({ fontFamily: 'InstrumentSans' });
  });

  test("the byline reads at full strength, so it's the credit; the Feed and date stay quieter (FEE-41)", async () => {
    await open({ colorScheme: 'dark', section: 'article' });
    expect(await screen.findByText('By Terrence O’Brien')).toHaveProp('className', expect.stringContaining('text-text'));
    expect(screen.getByText('By Terrence O’Brien')).not.toHaveProp('className', expect.stringContaining('text-text-muted'));
    expect(screen.getByText(FIXTURE_ARTICLE.feedTitle)).toHaveProp('className', expect.stringContaining('text-text-muted'));
  });

  test("the lead image shows once, even when it's also the first image in the text", async () => {
    await open({ colorScheme: 'dark', section: 'article' });
    await screen.findByRole('heading', { name: ARTICLE });
    expect(screen.getAllByTestId('block-image')).toHaveLength(1);
  });

  test('an Article without a lead image goes straight from its meta to its text', async () => {
    await open({ colorScheme: 'dark', section: 'article', article: 'no-lead-image' });
    await screen.findByRole('heading', { name: ARTICLE });
    expect(screen.queryAllByTestId('block-image')).toHaveLength(0);
    expect(screen.queryByTestId('lead-image')).not.toBeOnTheScreen();
  });

  test("a long Feed name stays on one line, and the date is never cut", async () => {
    await open({ colorScheme: 'light', section: 'article', article: 'long-feed-name' });
    expect(await screen.findByText('The Verge - Full RSS for subscribers | The Verge')).toHaveProp('numberOfLines', 1);
    expect(screen.getByText(publishedDate(FIXTURE_ARTICLE.publishedAt))).not.toHaveProp('numberOfLines');
  });

  test.each(['dark', 'light'] as const)(
    "in %s, scrolled text passes under a strip that tints, never under the status bar's icons (Q18, FEED-193)",
    async (colorScheme) => {
      await open({ colorScheme, section: 'article' });
      await screen.findByRole('heading', { name: ARTICLE });
      expectBacking(colorScheme, 'page');
      const scroll = (y: number) => fireEvent.scroll(screen.getByTestId('reading-scroll'), { nativeEvent: { contentOffset: { x: 0, y } } });
      await act(async () => scroll(300));
      expectBacking(colorScheme, 'tinted');
      await act(async () => scroll(0));
      expectBacking(colorScheme, 'page');
    },
  );

  test('the Article ends plainly: a rule, then Open original, as a button (Q8)', async () => {
    const user = userEvent.setup();
    await open({ colorScheme: 'dark', section: 'article' });
    await user.press(await screen.findByRole('button', { name: 'Open original' }));
    expect(WebBrowser.openBrowserAsync).toHaveBeenLastCalledWith(FIXTURE_ARTICLE.link);
    expect(screen.getByTestId('article-end')).toBeOnTheScreen();
  });

  test("when the page couldn't be read, Open original opens it in the browser (Q6)", async () => {
    const user = userEvent.setup();
    await open({ colorScheme: 'dark', section: 'article', article: 'unextracted' });
    await user.press(await screen.findByRole('button', { name: 'Open original' }));
    expect(WebBrowser.openBrowserAsync).toHaveBeenLastCalledWith(FIXTURE_UNEXTRACTED_ARTICLE.link);
  });

  test('while the page is read, TalkBack hears it when the text arrives (Q15)', async () => {
    await open({ colorScheme: 'dark', section: 'article', article: 'extracting' });
    expect(await screen.findByText(BRINGING)).toHaveProp('accessibilityLiveRegion', 'polite');
  });

  test('draws every kind of block with native components (T17, Q8)', async () => {
    await open({ colorScheme: 'dark', section: 'article' });
    await screen.findByRole('heading', { name: ARTICLE_TITLE });
    expect(screen.getByRole('img', { name: 'A military drone on a runway' })).toBeOnTheScreen();
    expect(screen.getByText('Photo by John Moore / Getty Images')).toBeOnTheScreen();
    expect(screen.getByRole('heading', { name: 'What was on the table' })).toBeOnTheScreen();
    expect(screen.getByText(/A ban on weapons that pick targets/)).toBeOnTheScreen();
    expect(screen.getByText('The window for preventive regulation is closing.')).toBeOnTheScreen();
    expect(screen.getByText(/The Verge/)).toBeOnTheScreen();
  });

  test('opening an Article marks it Read (P7)', async () => {
    const w = await open({ colorScheme: 'dark', section: 'article' });
    await screen.findByRole('heading', { name: FIXTURE_ARTICLE.title });
    expect(w.feedsLog.read).toEqual([FIXTURE_ROWS[0].id]);
  });

  test('a missing Article marks nothing Read', async () => {
    const w = await open({ colorScheme: 'dark', section: 'article', article: 'missing' });
    await screen.findByRole('heading', { name: 'This Article isn’t available.' });
    expect(w.feedsLog.read).toEqual([]);
  });

  test('links and Open original open in the browser (Q8)', async () => {
    const user = userEvent.setup();
    await open({ colorScheme: 'dark', section: 'article' });
    await user.press(await screen.findByRole('link', { name: 'Reuters reports' }));
    expect(WebBrowser.openBrowserAsync).toHaveBeenLastCalledWith('https://www.reuters.com/');
    await user.press(screen.getByRole('button', { name: 'Open original' }));
    expect(WebBrowser.openBrowserAsync).toHaveBeenLastCalledWith(FIXTURE_ARTICLE.link);
  });

  test('an omitted block offers the original', async () => {
    const user = userEvent.setup();
    await open({ colorScheme: 'dark', section: 'article', article: 'omitted' });
    expect(await screen.findByText('A video isn’t shown here.')).toBeOnTheScreen();
    expect(screen.getByText('A table isn’t shown here.')).toBeOnTheScreen();
    await user.press(screen.getAllByRole('link', { name: 'Open original' })[0]);
    expect(WebBrowser.openBrowserAsync).toHaveBeenLastCalledWith(FIXTURE_ARTICLE.link);
  });

  test.each([
    ['a too-long id', `/article/${'a'.repeat(200)}`],
    ['an id with symbols', '/article/..%2F..%2Fgallery'],
    ['an id with spaces', '/article/a%20b'],
    ['an upper-case id', '/article/A1'],
  ])('a link with %s shows nothing of any Article (Q25)', async (_case, url) => {
    await open({ colorScheme: 'dark', section: 'article' }, url);
    expect(await screen.findByRole('heading', { name: 'This Article isn’t available.' })).toBeOnTheScreen();
    expect(screen.queryByText('Talks resume next year.')).not.toBeOnTheScreen();
  });
});

describe('links into Feeds screens (Q25)', () => {
  test('unexpected parameters are ignored', async () => {
    await open({ colorScheme: 'dark', section: 'article' }, '/article/a1?id=../gallery&extra=%3Cscript%3E');
    expect(await screen.findByRole('heading', { name: FIXTURE_ARTICLE.title })).toBeOnTheScreen();
  });

  test.each(['/article/a1'])('signed out, %s opens sign-in instead', async (url) => {
    await open({ colorScheme: 'dark', auth: 'signed-out' }, url);
    expect(await screen.findByRole('heading', { name: 'feedPad' })).toBeOnTheScreen();
    expect(screen.queryByText('Talks resume next year.')).not.toBeOnTheScreen();
    expect(screen.queryByLabelText('Address or Handle')).not.toBeOnTheScreen();
  });
});

const ARTICLE_TITLE = FIXTURE_ARTICLE.title;

describe('Remove, from a Feed\'s chip (FEE-97, T23, Q32)', () => {
  /** Answers the open "Remove …?" dialog (FEE-49). */
  const confirm = async (text: 'Remove' | 'Cancel') =>
    userEvent.press(within(screen.getByRole('alertdialog')).getByRole('button', { name: text }));

  test('a long-press on a Feed\'s chip offers Remove by name', async () => {
    const user = userEvent.setup();
    await open({ colorScheme: 'dark', feeds: 'some', feed: 'f1' });
    expect(screen.queryByRole('button', { name: 'Remove The Verge' })).not.toBeOnTheScreen();
    await user.longPress(await screen.findByRole('tab', { name: 'The Verge' }));
    expect(screen.getByRole('button', { name: 'Remove The Verge' })).toBeOnTheScreen();
  });

  test('Remove asks first, saying its Articles go too; confirming removes it and shows All', async () => {
    const user = userEvent.setup();
    const w = await open({ colorScheme: 'dark', feeds: 'some', feed: 'f1' });
    await user.longPress(await screen.findByRole('tab', { name: 'The Verge' }));
    await user.press(screen.getByRole('button', { name: 'Remove The Verge' }));
    expect(screen.queryByRole('button', { name: 'Remove The Verge' })).not.toBeOnTheScreen();
    expect(w.feedsLog.removed).toEqual([]);
    const dialog = screen.getByRole('alertdialog', { name: 'Remove The Verge?' });
    expect(within(dialog).getByText('Its Articles go too.')).toBeOnTheScreen();
    await confirm('Remove');
    expect(screen.queryByRole('alertdialog')).not.toBeOnTheScreen();
    expect(w.feedsLog.removed).toEqual(['f1']);
    expect(screen.getByRole('tab', { selected: true })).toHaveAccessibleName('All');
    expect(screen.queryByRole('tab', { name: 'The Verge' })).not.toBeOnTheScreen();
    expect(within(screen.getByTestId('top-bar')).getByRole('heading')).toHaveTextContent('Feeds');
  });

  test('cancelling keeps the Feed and stays on its page', async () => {
    const user = userEvent.setup();
    const w = await open({ colorScheme: 'dark', feeds: 'some', feed: 'f1' });
    await user.longPress(await screen.findByRole('tab', { name: 'The Verge' }));
    await user.press(screen.getByRole('button', { name: 'Remove The Verge' }));
    await confirm('Cancel');
    expect(screen.queryByRole('alertdialog')).not.toBeOnTheScreen();
    expect(w.feedsLog.removed).toEqual([]);
    expect(screen.getByRole('tab', { selected: true })).toHaveAccessibleName('The Verge');
  });

  test('TalkBack\'s Remove action on a chip asks the same question', async () => {
    await open({ colorScheme: 'dark', feeds: 'some' });
    const chip = await screen.findByRole('tab', { name: 'Calm Notes' });
    await act(async () => chip.props.onAccessibilityAction({ nativeEvent: { actionName: 'remove' } }));
    expect(screen.getByRole('alertdialog', { name: 'Remove Calm Notes?' })).toBeOnTheScreen();
  });

  test('a Feed with no Articles yet offers Remove there too (Q34)', async () => {
    const user = userEvent.setup();
    const w = await open({ colorScheme: 'dark', feeds: 'some', chips: 'many', feed: 'f4' });
    await user.press(await screen.findByRole('button', { name: 'Remove Farnam Street' }));
    await confirm('Remove');
    expect(w.feedsLog.removed).toEqual(['f4']);
    expect(screen.getByRole('tab', { selected: true })).toHaveAccessibleName('All');
  });

  test("a remove that doesn't reach the server says so, and keeps the Feed (Q5)", async () => {
    const toast = jest.spyOn(ToastAndroid, 'show').mockImplementation(() => {});
    const user = userEvent.setup();
    const w = await open({ colorScheme: 'dark', feeds: 'some', feed: 'f1', removes: 'fail' });
    await user.longPress(await screen.findByRole('tab', { name: 'The Verge' }));
    await user.press(screen.getByRole('button', { name: 'Remove The Verge' }));
    await confirm('Remove');
    expect(toast).toHaveBeenCalledWith("Couldn't remove The Verge. Try again.", ToastAndroid.SHORT);
    expect(w.feedsLog.removed).toEqual([]);
    expect(screen.getByRole('tab', { selected: true })).toHaveAccessibleName('The Verge');
    toast.mockRestore();
  });
});

describe('lesser buttons are flat and tonal (FEED-236)', () => {
  test.each([
    ['Try again', { colorScheme: 'light', feeds: 'some', failing: 'day', feed: 'f1' }],
    ['Remove The Verge', { colorScheme: 'dark', feeds: 'some', failing: 'day', feed: 'f1' }],
    ['Open original', { colorScheme: 'light', section: 'article', article: 'unextracted' }],
    // The way to the original at the end of an Article that was read in full.
    ['Open original', { colorScheme: 'dark', section: 'article' }],
  ] as const)('%s', async (name, spec) => {
    await open(spec);
    expect(faceOf(await screen.findByRole('button', { name }))).toMatchObject({ ...depthStyle(spec.colorScheme, 'tonal'), borderRadius: 20 });
  });
});

// FEE-48, kept by FEE-114: while the Article loads, the title the list already had is shown, so the page fades
// in with its headline, in the same headline that stays once the Article arrives.
describe('the headline is there from the first frame, and stays the same headline (FEE-48)', () => {
  const [first] = FIXTURE_ROWS;

  test('while the Article loads, the headline shows the title the list had, ready to land on', async () => {
    await open({ colorScheme: 'dark', section: 'article', article: 'loading-with-title' });
    const headline = await screen.findByRole('heading', { name: first.title });
    expect(headline).toBeOnTheScreen();
    // Nothing else yet: no Save, no text.
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeOnTheScreen();
  });

  test('when the Article arrives, the same headline stays: it is never swapped for another', async () => {
    let arrive: () => void = () => {};
    const world = createWorld({ colorScheme: 'dark', section: 'article' });
    // Loading, with the row's title, until `arrive`; then the world's real Article.
    const feeds = {
      ...world.feeds,
      useArticle: (id: string): ArticleView => {
        const real = world.feeds.useArticle(id);
        const [arrived, setArrived] = useState(false);
        arrive = () => setArrived(true);
        return arrived ? real : { status: 'loading', title: first.title };
      },
    };
    await renderWorld({ ...world, feeds });
    const before = await screen.findByRole('heading', { name: first.title });
    await act(async () => arrive());
    // The Article's arrived once its page offers Open original.
    expect(await screen.findByRole('button', { name: 'Open original' })).toBeOnTheScreen();
    expect(screen.getByRole('heading', { name: first.title })).toBe(before);
    world.dispose();
  });
});
