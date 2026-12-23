import type { Account } from '@/auth/auth-context';
import type { ArticleRow, FeedChip, FeedPreview, LinkGroup, ReadingArticle } from '@/feeds/feeds-data';

import { FIREBALL_ICON, FRAME_PHOTO, INFOGRAPHIC, PORTRAIT_PHOTO, RUNWAY_PHOTO, VERGE_ICON } from '@/worlds/fixture-images';

/** A row with a title: every fixture row but the untitled posts (FEED-179). */
type TitledRow = ArticleRow & { title: string };
/** An Article with a title: every fixture Article but the untitled post (FEED-179). */
type TitledArticle = ReadingArticle & { title: string };

/** Midday UTC, so the date reads the same in every time zone a test runs in. */
const day = (d: number) => Date.UTC(2026, 10, d, 12);

const VERGE = 'The Verge';

/** When a world's Feeds were last fetched: five minutes before "now" (FEE-47). */
export const FIXTURE_LAST_UPDATED_AGO = 5 * 60_000;

/** Two hours after the newest fixture Article: the "now" fixture rows are seen from. */
export const FIXTURE_NOW = Date.UTC(2026, 10, 21, 14);

const VERGE_FACE = { feedId: 'f1', feedTitle: VERGE, faviconUrl: VERGE_ICON };

/**
 * All, as a few Feeds would fill it: newest first, with every kind of row (P12): image and
 * Subtitle, no image, no Subtitle, a long title, a Feed with no favicon, and one Read; one
 * author, two, and none (FEE-41).
 */
/**
 * The thumbhashes of the runway and frame photos, as the server makes them (FEE-167): sharp shrinks each to 100 px and
 * `thumbhash` encodes it. Made again if `scripts/draw-fixture-images.py` redraws the photos.
 */
const RUNWAY_THUMBHASH = 'oucJHYSIiHePeIdzhmmIineAeAeI';
const FRAME_THUMBHASH = '5SgOHYSod2ePeHd2hqh3ePiFjU/o';

export const FIXTURE_ROWS: TitledRow[] = [
  {
    id: 'a1',
    title: 'The UN fails to agree on rules regulating ‘killer robots’',
    subtitle: 'Countries agree to ‘start discussing options’ for rules around autonomous weapons.',
    imageUrl: RUNWAY_PHOTO,
    thumbhash: RUNWAY_THUMBHASH,
    authors: ['Terrence O’Brien'],
    ...VERGE_FACE,
    publishedAt: day(21),
    read: false,
  },
  {
    id: 'a2',
    title: 'The FBI and USDA were reportedly hacked',
    subtitle: 'Investigators say the intrusions began months ago and reached systems holding staff records.',
    authors: ['Emma Roth', 'Jay Peters'],
    ...VERGE_FACE,
    publishedAt: day(20),
    read: true,
  },
  {
    id: 'a3',
    title: 'Amazon’s first digital photo frame is up to 50 percent off for Black Friday, and it’s the cheapest it has ever been',
    imageUrl: FRAME_PHOTO,
    thumbhash: FRAME_THUMBHASH,
    ...VERGE_FACE,
    publishedAt: day(19),
    read: false,
  },
  { id: 'a4', feedId: 'f2', title: 'A quiet guide to slow reading', feedTitle: 'Calm Notes', publishedAt: day(17), read: false },
];

/**
 * Daring Fireball's last posts, kept although they're months old (FEE-93): a Feed keeps its five newest,
 * whatever their age, so a rare writer's page shows them. All stays on the last 30 days, so
 * these show only on Daring Fireball's own page. One is Read, so it's dimmed there as in All.
 */
export const FIXTURE_KEPT_ROWS: TitledRow[] = [
  {
    id: 'k1',
    feedId: 'f3',
    title: 'The iPhone’s quiet year',
    feedTitle: 'Daring Fireball',
    faviconUrl: FIREBALL_ICON,
    authors: ['John Gruber'],
    publishedAt: Date.UTC(2026, 9, 7, 12),
    read: false,
  },
  {
    id: 'k2',
    feedId: 'f3',
    title: 'Notes on a long summer',
    feedTitle: 'Daring Fireball',
    faviconUrl: FIREBALL_ICON,
    authors: ['John Gruber'],
    publishedAt: Date.UTC(2026, 8, 2, 12),
    read: true,
  },
];

/** More of The Verge's last 30 days, for a frequent site with more than five on its page (FEE-93). */
export const FIXTURE_BUSY_ROWS: TitledRow[] = [16, 14, 12, 10].map((d, i) => ({
  id: `b${i + 1}`,
  title: [
    'Google’s new phone is mostly the old one',
    'The best e-readers to buy right now',
    'A smaller tablet makes a quiet comeback',
    'Why every app wants to be a browser',
  ][i],
  ...VERGE_FACE,
  publishedAt: day(d),
  read: false,
}));

/**
 * A month of a frequent site, older than every other fixture Article (FEED-178): enough rows that All runs past two
 * screens, so the floating button turns into Back to top.
 */
export const FIXTURE_LONG_ROWS: TitledRow[] = [
  'The quiet return of the headphone jack',
  'What a good charger actually does',
  'Smart glasses, again',
  'The year in foldables',
  'A router that stays out of the way',
  'Why your TV is watching you',
  'The case for a boring phone',
  'Small cameras, big sensors',
  'The keyboard you didn’t know you wanted',
  'Batteries are getting better, slowly',
  'A watch that lasts a week',
  'The best budget earbuds',
  'Repairable laptops are finally here',
  'Your next car is a computer',
  'The end of the cable drawer',
  'A speaker for every room',
  'The tablet that replaced my laptop',
  'Phones are getting heavier again',
  'What happened to the stylus',
  'A quieter mechanical keyboard',
  'The streaming bundle is back',
  'Why chargers got smaller',
  'A better webcam for the home office',
  'The smart home finally works',
  'E-ink is having a moment',
  'The best travel adapters',
  'A month with a flip phone',
  'Printers are still terrible',
  'The return of the physical button',
  'Your router needs an update',
  'A drone for the rest of us',
  'The last great MP3 player',
].map((title, i) => ({ id: `l${i + 1}`, title, ...VERGE_FACE, publishedAt: day(9) - i * 6 * 3_600_000, read: false }));

/**
 * Two Articles a fetch brings while the screen is open (FEE-102): newer than every other, between the
 * newest fixture Article and "now", from The Verge, so they reach All and The Verge's page alike.
 */
export const FIXTURE_ARRIVED_ROWS: TitledRow[] = [
  { id: 'n1', title: 'A new kind of laptop hinge', ...VERGE_FACE, publishedAt: Date.UTC(2026, 10, 21, 13, 30), read: false },
  { id: 'n2', title: 'The week in phones', ...VERGE_FACE, publishedAt: Date.UTC(2026, 10, 21, 13), read: false },
];

/** A big batch a fetch brings at once (FEED-219): the two above and ten older, still newer than the rest, from The Verge. */
export const FIXTURE_MANY_ARRIVED_ROWS: TitledRow[] = [
  ...FIXTURE_ARRIVED_ROWS,
  ...[
    'Foldables, two years on',
    'The quiet keyboard',
    'Why chargers got small',
    'A camera with one button',
    'The tablet nobody asked for',
    'Earbuds that fit',
    'Streaming gets a remote again',
    'The smallest smart speaker',
    'A watch that lasts a month',
    'The case for wired headphones',
  ].map((title, i) => ({ id: `n${i + 3}`, title, ...VERGE_FACE, publishedAt: Date.UTC(2026, 10, 21, 12, 50 - i * 4), read: false })),
];

/** Every Article in All Read. */
export const FIXTURE_READ_ROWS: TitledRow[] = FIXTURE_ROWS.map((row) => ({ ...row, read: true }));

/** An Article with every kind of block the Reading view draws (T17). */
export const FIXTURE_ARTICLE: TitledArticle = {
  title: FIXTURE_ROWS[0].title,
  feedId: 'f1',
  feedTitle: VERGE,
  publishedAt: day(21),
  link: 'https://www.theverge.com/tech/1039554/un-regulations-killer-robots',
  subtitle: 'Countries agreed only to start discussing options for autonomous weapons.',
  authors: ['Terrence O’Brien'],
  // The Feed's lead image is also the first image in its text: the Reading view shows it once.
  imageUrl: RUNWAY_PHOTO,
  imageSize: { width: 2040, height: 1360 },
  omitted: [],
  blocks: [
    {
      type: 'image',
      src: RUNWAY_PHOTO,
      alt: 'A military drone on a runway',
      caption: 'Photo by John Moore / Getty Images',
      width: 2040,
      height: 1360,
    },
    {
      type: 'paragraph',
      spans: [
        { text: 'After a week of talks, countries agreed only to ' },
        { text: 'start discussing options', italic: true },
        { text: ' for rules around autonomous weapons, ' },
        { text: 'Reuters reports', href: 'https://www.reuters.com/' },
        { text: '.' },
      ],
    },
    { type: 'heading', spans: [{ text: 'What was on the table' }] },
    {
      type: 'list',
      ordered: false,
      items: [
        [{ text: 'A ban on weapons that pick targets without a person' }],
        [{ text: 'Rules for ' }, { text: 'meaningful human control', bold: true }],
      ],
    },
    {
      type: 'quote',
      paragraphs: [[{ text: 'The window for preventive regulation is closing.' }]],
    },
    { type: 'paragraph', spans: [{ text: 'Talks resume next year.' }] },
  ],
};

/** An Article with no lead image: its text starts straight after the meta (P13). */
export const FIXTURE_NO_LEAD_IMAGE_ARTICLE: TitledArticle = {
  ...FIXTURE_ARTICLE,
  imageUrl: undefined,
  blocks: FIXTURE_ARTICLE.blocks.filter((block) => block.type !== 'image'),
};

/** An Article credited to four people: the byline names two and counts the rest (FEE-41). */
export const FIXTURE_SEVERAL_AUTHORS_ARTICLE: TitledArticle = {
  ...FIXTURE_ARTICLE,
  authors: ['Terrence O’Brien', 'Emma Roth', 'Jay Peters', 'Sheena Vasani'],
};

/** An Article its Feed credits to nobody: no byline line at all. */
export const FIXTURE_NO_AUTHOR_ARTICLE: TitledArticle = { ...FIXTURE_ARTICLE, authors: undefined };

/** A Feed whose name won't fit on one line, as The Verge's subscriber Feed names itself. */
export const FIXTURE_LONG_FEED_ARTICLE: TitledArticle = {
  ...FIXTURE_ARTICLE,
  feedTitle: 'The Verge - Full RSS for subscribers | The Verge',
};

const CALM_SUBTITLE = 'Why reading slowly is worth it, and how to start.';

/** A summary-only Article whose page is still being read (FEE-25, T8). */
export const FIXTURE_EXTRACTING_ARTICLE: TitledArticle = {
  title: 'The Art of Slow Reading',
  feedId: 'f2',
  feedTitle: 'Calm Notes',
  publishedAt: day(18),
  link: 'https://calmnotes.example/2026/slow-reading',
  subtitle: CALM_SUBTITLE,
  blocks: [{ type: 'paragraph', spans: [{ text: CALM_SUBTITLE }] }],
  omitted: [],
  page: 'extracting',
};

/** A summary-only Article whose page couldn't be read: the fallback (Q6). */
export const FIXTURE_UNEXTRACTED_ARTICLE: TitledArticle = {
  ...FIXTURE_EXTRACTING_ARTICLE,
  // An image, so the gallery shows the fallback as a reader would see it.
  imageUrl: RUNWAY_PHOTO,
  page: 'unavailable',
};

/** An Article whose Feed had a video and a table, which feedPad doesn't show yet. */
export const FIXTURE_OMITTED_ARTICLE: TitledArticle = {
  ...FIXTURE_ARTICLE,
  omitted: ['video', 'table'],
  blocks: [
    { type: 'paragraph', spans: [{ text: 'Here is the launch in full:' }] },
    { type: 'omitted', kind: 'video' },
    { type: 'paragraph', spans: [{ text: 'And how the prices compare:' }] },
    { type: 'omitted', kind: 'table' },
  ],
};

/**
 * An Article with code (FEE-149), from three of the owner's Feeds: React Native's (Prism), React's (Sandpack) and
 * Daring Fireball's (plain), each token with the role its source gave it.
 */
export const FIXTURE_CODE_ARTICLE: TitledArticle = {
  ...FIXTURE_ARTICLE,
  blocks: [
    { type: 'paragraph', spans: [{ text: 'Add the listener once the view is there:' }] },
    {
      type: 'code',
      lines: [
        [{ text: "const", role: 'keyword' }, { text: " ref " }, { text: "=" }, { text: " " }, { text: "useRef", role: 'function' }, { text: "(" }, { text: "null", role: 'keyword' }, { text: ")" }, { text: ";" }],
        [],
        [{ text: "useEffect", role: 'function' }, { text: "(" }, { text: "(" }, { text: ")" }, { text: " " }, { text: "=>" }, { text: " " }, { text: "{" }],
        [{ text: "  " }, { text: "const", role: 'keyword' }, { text: " " }, { text: "onClick", role: 'function' }, { text: " " }, { text: "=" }, { text: " event " }, { text: "=>" }, { text: " " }, { text: "{" }],
        [{ text: "    " }, { text: "// ...", role: 'comment' }],
        [{ text: "  " }, { text: "}" }, { text: ";" }],
        [{ text: "  ref" }, { text: "." }, { text: "current" }, { text: "?." }, { text: "addEventListener", role: 'function' }, { text: "(" }, { text: "'click'", role: 'string' }, { text: "," }, { text: " onClick" }, { text: ")" }, { text: ";" }],
        [{ text: "  " }, { text: "return", role: 'keyword' }, { text: " " }, { text: "(" }, { text: ")" }, { text: " " }, { text: "=>" }, { text: " ref" }, { text: "." }, { text: "current" }, { text: "?." }, { text: "removeEventListener", role: 'function' }, { text: "(" }, { text: "'click'", role: 'string' }, { text: "," }, { text: " onClick" }, { text: ")" }, { text: ";" }],
        [{ text: "}" }, { text: "," }, { text: " " }, { text: "[" }, { text: "]" }, { text: ")" }, { text: ";" }],
      ],
    },
    { type: 'paragraph', spans: [{ text: 'Wrap what changes in a ViewTransition:' }] },
    {
      type: 'code',
      lines: [
        [{ text: "import", role: 'keyword' }, { text: " " }, { text: "{" }, { text: " " }, { text: "ViewTransition" }, { text: " " }, { text: "}" }, { text: " " }, { text: "from", role: 'keyword' }, { text: " " }, { text: "'react'", role: 'string' }, { text: ";" }],
        [],
        [{ text: "{" }, { text: "isShowing" }, { text: " && " }, { text: "(" }],
        [{ text: "  " }, { text: "<" }, { text: "ViewTransition", role: 'function' }, { text: ">" }],
        [{ text: "    " }, { text: "<" }, { text: "Component", role: 'function' }, { text: " " }, { text: "/>" }],
        [{ text: "  " }, { text: "</" }, { text: "ViewTransition", role: 'function' }, { text: ">" }],
        [{ text: ")" }, { text: "}" }],
      ],
    },
    { type: 'paragraph', spans: [{ text: 'Your highlight colour, from Terminal:' }] },
    {
      type: 'code',
      lines: [
        [{ text: "❯ defaults read -g AppleHighlightColor" }],
        [{ text: "0.200000 0.400000 0.600000 Other" }],
      ],
    },
  ],
};

/**
 * An Article with posts from other sites (FEE-151), as 404 Media's GTA memes story embeds them: an X post with its
 * author, one whose author line is missing, and an Instagram post, whose embed carries no words.
 */
export const FIXTURE_POSTS_ARTICLE: TitledArticle = {
  ...FIXTURE_ARTICLE,
  blocks: [
    { type: 'paragraph', spans: [{ text: 'The White House’s account led the way:' }] },
    {
      type: 'post',
      site: 'X',
      url: 'https://x.com/VP/status/2123553176574132612',
      author: 'Vice President JD Vance',
      handle: '@VP',
      paragraphs: [[{ text: 'The Golden Age is now.' }]],
    },
    { type: 'paragraph', spans: [{ text: 'Others followed within the hour.' }] },
    { type: 'post', site: 'X', url: 'https://x.com/CBPAMO/status/2123886074510385661', paragraphs: [[{ text: 'It’s not a game, the border is closed!' }]] },
    { type: 'post', site: 'Instagram', url: 'https://www.instagram.com/p/Df863EXpEJ5/', paragraphs: [] },
  ],
};

/**
 * An Article with videos (FEE-150), from the owner's Feeds: a YouTube clip and a portrait video file (404 Media), and a
 * Vimeo video with the thumbnail Vimeo gave and one without (Daring Fireball).
 */
export const FIXTURE_VIDEOS_ARTICLE: TitledArticle = {
  ...FIXTURE_ARTICLE,
  blocks: [
    { type: 'paragraph', spans: [{ text: 'News footage from 2002:' }] },
    { type: 'video', kind: 'youtube', id: 'tfOgKEYbdV8', thumbnail: RUNWAY_PHOTO },
    { type: 'paragraph', spans: [{ text: 'It plays a sandstorm:' }] },
    {
      type: 'video',
      kind: 'file',
      src: 'https://storage.ghost.io/c/0f/76/0f76b548-bc58-4f25-abc3-3f5ebca07da4/content/media/2026/11/sandstorm.mp4',
      width: 720,
      height: 1280,
    },
    { type: 'paragraph', spans: [{ text: 'Touch and glow, in motion:' }] },
    { type: 'video', kind: 'vimeo', id: '1243971093', thumbnail: RUNWAY_PHOTO },
    { type: 'video', kind: 'vimeo', id: '1243971094' },
    { type: 'paragraph', spans: [{ text: 'On its own site, and on TikTok:' }] },
    {
      type: 'video',
      kind: 'file',
      src: 'https://videos.files.wordpress.com/4cLTLvfD/demo-wrong-plate-quad-v1-1080_mp4_hd.mp4',
      width: 1920,
      height: 1080,
      poster: RUNWAY_PHOTO,
    },
    { type: 'video', kind: 'tiktok', id: '7718494003909381389' },
  ],
};

/** The feeds a site like The Verge advertises, to choose from (T21). */
export const FIXTURE_CHOICES = [
  { url: 'https://www.theverge.com/rss/index.xml', title: 'The Verge' },
  { url: 'https://www.theverge.com/rss/reviews/index.xml', title: 'The Verge – Reviews' },
  { url: 'https://www.theverge.com/rss/policy/index.xml', title: 'The Verge – Policy' },
];

/**
 * The chip row (P9): the Feeds by their newest Article. Calm Notes has no
 * icon; Daring Fireball has no Articles in the last 30 days, only its kept older ones (FEE-93).
 */
export const FIXTURE_CHIPS: FeedChip[] = [
  { id: 'f1', title: VERGE, faviconUrl: VERGE_ICON },
  { id: 'f2', title: 'Calm Notes' },
  { id: 'f3', title: 'Daring Fireball', faviconUrl: FIREBALL_ICON },
];

/**
 * Posts from a Mastodon and a Bluesky account (FEED-179): untitled Articles, their own words for a title, among All's
 * titled ones, and a link blog's: Briefs (D80). Two with a picture, two long enough to run past their lines, and short
 * ones. Made-up people (Q22).
 */
const hour = (h: number) => Date.UTC(2026, 10, 21, h);
const MASTODON_FACE = { feedId: 'fm', feedTitle: 'Jane Example' };
const DIGEST_FACE = { feedId: 'fl', feedTitle: 'Link Digest' };
const BLUESKY_FACE = { feedId: 'fb', feedTitle: 'Sam Example' };
export const FIXTURE_SOCIAL_ROWS: ArticleRow[] = [
  {
    id: 's1',
    text: 'The garden is finally coloured for autumn: the maple by the gate went red overnight.',
    imageUrl: FRAME_PHOTO,
    thumbhash: FRAME_THUMBHASH,
    ...MASTODON_FACE,
    publishedAt: hour(13),
    read: false,
    brief: true,
  },
  {
    id: 's2',
    text:
      'Long thought on slow reading: the best hour of my week is the one where nothing is new. I read the same essay twice, once for the argument and once for the sentences, and the second reading always finds something the first ran past. Feeds that move fast make that hour harder to find.',
    ...BLUESKY_FACE,
    publishedAt: hour(11),
    read: false,
    brief: true,
  },
  { id: 's3', text: 'Reading slowly today.', ...MASTODON_FACE, publishedAt: hour(9), read: false, brief: true },
  // A link blog's post: titled, with an author and a picture, which All leaves out.
  {
    id: 's4',
    title: 'Sources: a small paper buys back its printing press, a decade after selling it to pay for a website (Paper Example)',
    authors: ['Ana Example'],
    imageUrl: FRAME_PHOTO,
    thumbhash: FRAME_THUMBHASH,
    ...DIGEST_FACE,
    publishedAt: hour(7),
    read: false,
    brief: true,
  },
  { id: 's5', text: 'Tea, a window, and a long article. That’s the plan for the afternoon.', ...MASTODON_FACE, publishedAt: Date.UTC(2026, 10, 20, 15), read: false, brief: true },
];

/** The first post opened (FEED-179): no title, so no headline; its words are its text, with a link (FEED-180). */
export const FIXTURE_UNTITLED_ARTICLE: ReadingArticle = {
  feedId: 'fm',
  feedTitle: 'Jane Example',
  publishedAt: Date.UTC(2026, 10, 21, 13),
  link: 'https://social.example/@jane/1002',
  imageUrl: FRAME_PHOTO,
  omitted: [],
  blocks: [
    { type: 'paragraph', spans: [{ text: 'The garden is finally coloured for autumn: the maple by the gate went red overnight.' }] },
    { type: 'paragraph', spans: [{ text: 'More photos at ' }, { text: 'garden.example/autumn', href: 'https://garden.example/autumn' }] },
  ],
};

/** The two accounts' chips, after the sites' (FEED-179). */
export const FIXTURE_SOCIAL_CHIPS: FeedChip[] = [
  { id: 'fm', title: 'Jane Example' },
  { id: 'fb', title: 'Sam Example' },
  { id: 'fl', title: 'Link Digest' },
];

/** The Feed a world's Add a Feed adds: it joins the chips once added (FEE-45). */
export const FIXTURE_ADDED_CHIP: FeedChip = { id: 'f9', title: 'Kottke' };

/** What a world's Add a Feed previews (FEED-208): the Feed it then adds, with its five newest Articles. */
export const FIXTURE_PREVIEW: FeedPreview = {
  feedUrl: 'https://feeds.kottke.org/main',
  title: 'Kottke',
  siteUrl: 'https://kottke.org',
  iconUrl: FIREBALL_ICON,
  articles: [
    { title: 'The Ocean Is Louder Than It Used to Be', publishedAt: FIXTURE_NOW - 2 * 3_600_000 },
    { title: 'A Tiny Museum of Lost Umbrellas', publishedAt: FIXTURE_NOW - 6 * 3_600_000 },
    { title: 'How Typesetters Fit a Newspaper Before Computers', publishedAt: FIXTURE_NOW - 27 * 3_600_000 },
    { title: 'Ten Minutes of Rain on a Tin Roof', publishedAt: FIXTURE_NOW - 3 * 24 * 3_600_000 },
    { title: 'The Long Afterlife of a Pay Phone', publishedAt: FIXTURE_NOW - 9 * 24 * 3_600_000 },
  ],
};

/** An account's preview (FEED-208, T75): untitled posts, by their first words. Made-up people (Q22). */
export const FIXTURE_PREVIEW_UNTITLED: FeedPreview = {
  feedUrl: 'https://social.example/@jane.rss',
  title: 'Jane Example',
  siteUrl: 'https://social.example/@jane',
  articles: FIXTURE_SOCIAL_ROWS.filter((row) => row.feedId === 'fm').map(({ text, publishedAt }) => ({ text, publishedAt })),
};

/**
 * The Infatuation's Chicago page, which has no feed (FEED-228): its groups of links to follow, as served on
 * 2026-12-19. A real site, since following it is the point; the words are its own headlines.
 */
export const FIXTURE_LINK_GROUPS: LinkGroup[] = [
  {
    shape: '/chicago/guides/*',
    name: 'Guides',
    count: 23,
    samples: ['The Hit List: New Chicago Restaurants To Try Right Now', 'Chicago’s Best New Restaurants Of 2026', 'Chicago’s New Restaurant Openings'],
  },
  { shape: '/chicago/reviews/*', name: 'Reviews', count: 5, samples: ['Black Briar', 'Taan', 'Gibsons Tavern'] },
  { shape: '/chicago/cuisines/*', name: 'Cuisines', count: 5, samples: ['American', 'Thai', 'Sandwiches'] },
];

/** That page previewed by its Reviews and Guides (FEED-228): its first links, in the page's order, undated. */
export const FIXTURE_PAGE_PREVIEW: FeedPreview = {
  feedUrl: 'https://www.theinfatuation.com/chicago',
  title: 'The Infatuation',
  siteUrl: 'https://www.theinfatuation.com',
  articles: [
    { title: 'The Hit List: New Chicago Restaurants To Try Right Now' },
    { title: 'Chicago’s Best New Restaurants Of 2026' },
    { title: 'Black Briar' },
    { title: 'Taan' },
    { title: 'Gibsons Tavern' },
  ],
};

/** A new newsletter inbox (FEED-208): no Articles yet, and no icon, but it can still be added. */
export const FIXTURE_PREVIEW_EMPTY: FeedPreview = {
  feedUrl: 'https://kill-the-newsletter.example/feeds/abc123.xml',
  title: 'Money Stuff',
  siteUrl: 'https://kill-the-newsletter.example',
  articles: [],
};

/**
 * Each of The Verge's feeds, previewed (FEED-210): looking the site up shows the first; its menu previews the others.
 * Keyed by the feed's address in `FIXTURE_CHOICES`.
 */
export const FIXTURE_SITE_PREVIEWS: Record<string, FeedPreview> = Object.fromEntries(
  FIXTURE_CHOICES.map(({ url, title }, i) => [
    url,
    {
      feedUrl: url,
      title,
      siteUrl: 'https://www.theverge.com',
      iconUrl: VERGE_ICON,
      articles: [
        [
          { title: 'The UN fails to agree on rules regulating ‘killer robots’', publishedAt: FIXTURE_NOW - 3_600_000 },
          { title: 'Apple’s next laptop is thinner than its last', publishedAt: FIXTURE_NOW - 5 * 3_600_000 },
        ],
        [
          { title: 'The best e-reader is still the cheap one', publishedAt: FIXTURE_NOW - 4 * 3_600_000 },
          { title: 'This robot vacuum finally understands socks', publishedAt: FIXTURE_NOW - 30 * 3_600_000 },
        ],
        [{ title: 'What the new spectrum rules mean for your phone', publishedAt: FIXTURE_NOW - 2 * 24 * 3_600_000 }],
      ][i],
    } satisfies FeedPreview,
  ]),
);

/** Someone following eight Feeds, one with a long name: the chip row runs off-screen (FEE-44). */
export const FIXTURE_MANY_CHIPS: FeedChip[] = [
  { id: 'f1', title: 'The Verge - Full RSS for subscribers | The Verge', faviconUrl: VERGE_ICON },
  { id: 'f2', title: 'Calm Notes' },
  { id: 'f3', title: 'Daring Fireball', faviconUrl: FIREBALL_ICON },
  { id: 'f4', title: 'Farnam Street' },
  { id: 'f5', title: 'Stratechery' },
  { id: 'f6', title: 'Six Colors' },
  { id: 'f7', title: 'MacStories' },
  { id: 'f8', title: 'Kottke' },
];

/** The signed-in User's Account (P17): a made-up person, never the owner's real Google account (Q22). */
export const FIXTURE_ACCOUNT: Account = { name: 'Ada Lovelace', email: 'ada@example.com', initial: 'A' };

/**
 * Images of every shape (FEE-166): a portrait lead, taller than the lead may be; a wide photo at its own shape; a long
 * infographic, taller than a screen; and a picture whose page gave no size, at 16:9.
 */
export const FIXTURE_IMAGE_SHAPES_ARTICLE: TitledArticle = {
  ...FIXTURE_ARTICLE,
  imageUrl: PORTRAIT_PHOTO,
  imageSize: { width: 320, height: 480 },
  blocks: [
    { type: 'paragraph', spans: [{ text: 'The delegates posed before the talks began.' }] },
    { type: 'image', src: RUNWAY_PHOTO, alt: 'A military drone on a runway', width: 480, height: 320 },
    { type: 'paragraph', spans: [{ text: 'Where each country stands, at a glance:' }] },
    { type: 'image', src: INFOGRAPHIC, alt: 'A chart of where each country stands', caption: 'Source: the UN', width: 200, height: 1000 },
    { type: 'paragraph', spans: [{ text: 'The hall, from the gallery:' }] },
    { type: 'image', src: FRAME_PHOTO, alt: 'The conference hall' },
    { type: 'paragraph', spans: [{ text: 'Talks resume next year.' }] },
  ],
};

/**
 * All's rows while their pictures are still on their way (FEE-167): each picture is an empty image that never draws, and
 * nothing goes over the network (FEE-70), so its row keeps showing the blur of its colours that its thumbhash draws.
 */
export const FIXTURE_IMAGES_LOADING_ROWS: TitledRow[] = FIXTURE_ROWS.map((row) => (row.imageUrl ? { ...row, imageUrl: 'data:image/jpeg;base64,' } : row));
