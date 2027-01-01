import type { CatalogWorld } from '@/worlds/world';

/** The app shell's worlds (FEE-18): the states a change to the shell is most likely to break. */
export const SHELL_WORLDS = [
  { id: 'dark', label: 'Dark, Feeds', spec: { colorScheme: 'dark' } },
  { id: 'light', label: 'Light, Feeds', spec: { colorScheme: 'light' } },
  { id: 'largest-font', label: 'Largest font size', spec: { colorScheme: 'dark', fontScale: 2 } },
  { id: 'remove-animations', label: 'Remove animations', spec: { colorScheme: 'dark', reduceMotion: true } },
] as const satisfies readonly CatalogWorld[];

export type ShellWorldId = (typeof SHELL_WORLDS)[number]['id'];

/** The sign-in screen's worlds (FEE-21). */
export const SIGN_IN_WORLDS = [
  { id: 'signed-out-dark', label: 'Signed out, dark', spec: { colorScheme: 'dark', auth: 'signed-out' } },
  { id: 'signed-out-light', label: 'Signed out, light', spec: { colorScheme: 'light', auth: 'signed-out' } },
  { id: 'signing-in', label: 'Signing in', spec: { colorScheme: 'dark', auth: 'signing-in' } },
  { id: 'not-allowed', label: 'Not on the allowlist', spec: { colorScheme: 'dark', auth: 'not-allowed' } },
  { id: 'failed', label: 'Sign-in failed', spec: { colorScheme: 'dark', auth: 'failed' } },
  {
    id: 'sign-in-largest-font',
    label: 'Sign in, largest font size',
    spec: { colorScheme: 'dark', auth: 'signed-out', fontScale: 2 },
  },
  {
    id: 'sign-in-remove-animations',
    label: 'Sign in, Remove animations',
    spec: { colorScheme: 'dark', auth: 'signed-out', reduceMotion: true },
  },
] as const satisfies readonly CatalogWorld[];

export type SignInWorldId = (typeof SIGN_IN_WORLDS)[number]['id'];

/** All, on the Feeds screen (FEE-23). */
export const ALL_WORLDS = [
  { id: 'all-dark', label: 'All, dark', spec: { colorScheme: 'dark', feeds: 'some' } },
  { id: 'all-light', label: 'All, light', spec: { colorScheme: 'light', feeds: 'some' } },
  { id: 'all-read', label: 'All, everything Read', spec: { colorScheme: 'dark', feeds: 'read' } },
  { id: 'all-empty', label: 'No Feeds yet', spec: { colorScheme: 'dark', feeds: 'none' } },
  { id: 'all-empty-light', label: 'No Feeds yet, light', spec: { colorScheme: 'light', feeds: 'none' } },
  { id: 'all-empty-largest-font', label: 'No Feeds yet, largest font size', spec: { colorScheme: 'dark', feeds: 'none', fontScale: 2 } },
  { id: 'all-loading', label: 'All, loading', spec: { colorScheme: 'dark', feeds: 'loading' } },
  { id: 'all-refreshing', label: 'All, refreshing', spec: { colorScheme: 'light', feeds: 'some', refreshing: true } },
  { id: 'all-largest-font', label: 'All, largest font size', spec: { colorScheme: 'dark', feeds: 'some', fontScale: 2 } },
  { id: 'all-feed', label: 'One Feed chosen', spec: { colorScheme: 'dark', feeds: 'some', feed: 'f1' } },
  { id: 'all-feed-light', label: 'One Feed chosen, light', spec: { colorScheme: 'light', feeds: 'some', feed: 'f2' } },
  // FEED-237: the title is the Feed's name, on one line however long.
  { id: 'feed-long-name', label: 'A very long Feed name', spec: { colorScheme: 'dark', feeds: 'some', chips: 'many', feed: 'f1' } },
  { id: 'feed-long-name-light', label: 'A very long Feed name, light', spec: { colorScheme: 'light', feeds: 'some', chips: 'many', feed: 'f1' } },
  {
    id: 'feed-long-name-largest-font',
    label: 'A very long Feed name, largest font size',
    spec: { colorScheme: 'dark', feeds: 'some', chips: 'many', feed: 'f1', fontScale: 2 },
  },
  // FEE-93: a Feed's page is empty only when the Feed has never had an Article.
  { id: 'all-feed-empty', label: 'A Feed with no Articles yet', spec: { colorScheme: 'dark', feeds: 'some', chips: 'many', feed: 'f4' } },
  // FEE-93: a rare writer's page shows its last posts, months old; a frequent site's shows its last 30 days.
  { id: 'feed-rare', label: 'A rare writer: last posts months ago', spec: { colorScheme: 'dark', feeds: 'some', feed: 'f3' } },
  { id: 'feed-rare-light', label: 'A rare writer, light', spec: { colorScheme: 'light', feeds: 'some', feed: 'f3' } },
  { id: 'feed-frequent', label: 'A frequent site: seven this month', spec: { colorScheme: 'dark', feeds: 'busy', feed: 'f1' } },
  { id: 'all-many-feeds', label: 'Many Feeds, one long name', spec: { colorScheme: 'dark', feeds: 'some', chips: 'many' } },
  // Offline (FEE-32): what's on screen stays, and the line under the title says so, quietly.
  { id: 'all-offline', label: 'Offline', spec: { colorScheme: 'dark', feeds: 'some', network: 'offline' } },
  { id: 'all-offline-light', label: 'Offline, light', spec: { colorScheme: 'light', feeds: 'some', network: 'offline' } },
  {
    id: 'all-many-feeds-largest-font',
    label: 'Many Feeds, largest font size',
    spec: { colorScheme: 'light', feeds: 'some', chips: 'many', fontScale: 2 },
  },
  // D79: a long-pressed chip opens in place, with Remove and Rename, then its name as a field.
  { id: 'feed-edit', label: "A Feed's chip, long-pressed", spec: { colorScheme: 'dark', feeds: 'some', feed: 'f1', chipEdit: { id: 'f1' } } },
  { id: 'feed-edit-light', label: "A Feed's chip, long-pressed, light", spec: { colorScheme: 'light', feeds: 'some', feed: 'f1', chipEdit: { id: 'f1' } } },
  {
    id: 'feed-edit-largest-font',
    label: "A Feed's chip, long-pressed, largest font size",
    spec: { colorScheme: 'dark', feeds: 'some', feed: 'f1', chipEdit: { id: 'f1' }, fontScale: 2 },
  },
  { id: 'feed-naming', label: 'Renaming a Feed', spec: { colorScheme: 'dark', feeds: 'some', feed: 'f1', chipEdit: { id: 'f1', naming: true } } },
  { id: 'feed-naming-light', label: 'Renaming a Feed, light', spec: { colorScheme: 'light', feeds: 'some', feed: 'f1', chipEdit: { id: 'f1', naming: true } } },
  // FEE-167: pictures still on their way, each row's square a blur of its picture's colours.
  { id: 'all-images-loading', label: 'Pictures loading', spec: { colorScheme: 'dark', feeds: 'images-loading' } },
  { id: 'all-images-loading-light', label: 'Pictures loading, light', spec: { colorScheme: 'light', feeds: 'images-loading' } },
  {
    id: 'all-images-loading-remove-animations',
    label: 'Pictures loading, Remove animations',
    spec: { colorScheme: 'dark', feeds: 'images-loading', reduceMotion: true },
  },
  {
    id: 'all-remove-animations',
    label: 'All, Remove animations',
    spec: { colorScheme: 'dark', feeds: 'some', reduceMotion: true },
  },
  // FEED-179: posts from a Mastodon and a Bluesky account, untitled, among titled Articles.
  { id: 'all-social', label: 'Posts among Articles', spec: { colorScheme: 'dark', feeds: 'social' } },
  { id: 'all-social-light', label: 'Posts among Articles, light', spec: { colorScheme: 'light', feeds: 'social' } },
  { id: 'all-social-largest-font', label: 'Posts among Articles, largest font size', spec: { colorScheme: 'dark', feeds: 'social', fontScale: 2 } },
  { id: 'feed-social', label: "A Mastodon account's page", spec: { colorScheme: 'dark', feeds: 'social', feed: 'fm' } },
] as const satisfies readonly CatalogWorld[];

export type AllWorldId = (typeof ALL_WORLDS)[number]['id'];

/**
 * New Articles arriving while Feeds is open (FEE-102): scrolled down, your place holds and a quiet note
 * says so; at the top, they're simply in view. Two Verge Articles arrive a moment after each opens.
 */
export const NEW_ARTICLES_WORLDS = [
  { id: 'arrive-scrolled', label: 'New Articles, scrolled down', spec: { colorScheme: 'dark', feeds: 'busy', arrivals: 'later', scrolled: true } },
  {
    id: 'arrive-scrolled-light',
    label: 'New Articles, scrolled down, light',
    spec: { colorScheme: 'light', feeds: 'busy', arrivals: 'later', scrolled: true },
  },
  {
    id: 'arrive-scrolled-largest-font',
    label: 'New Articles, scrolled down, largest font size',
    spec: { colorScheme: 'dark', feeds: 'busy', arrivals: 'later', scrolled: true, fontScale: 2 },
  },
  {
    id: 'arrive-scrolled-remove-animations',
    label: 'New Articles, scrolled down, Remove animations',
    spec: { colorScheme: 'dark', feeds: 'busy', arrivals: 'later', scrolled: true, reduceMotion: true },
  },
  { id: 'arrive-top', label: 'New Articles, at the top', spec: { colorScheme: 'dark', feeds: 'busy', arrivals: 'later' } },
  // FEE-104: at the top, with Remove animations on, the rows and the line change without moving (Q17).
  {
    id: 'arrive-top-remove-animations',
    label: 'New Articles, at the top, Remove animations',
    spec: { colorScheme: 'dark', feeds: 'busy', arrivals: 'later', reduceMotion: true },
  },
  {
    id: 'arrive-feed-scrolled',
    label: "New Articles on a Feed's page, scrolled down",
    spec: { colorScheme: 'dark', feeds: 'busy', feed: 'f1', arrivals: 'later', scrolled: true },
  },
] as const satisfies readonly CatalogWorld[];

export type NewArticlesWorldId = (typeof NEW_ARTICLES_WORLDS)[number]['id'];

/**
 * A big batch arriving at the top (FEED-219): twelve Verge Articles stream in one at a time, oldest first, on All
 * and on The Verge's page; with Remove animations they're all in at once.
 */
export const STREAM_WORLDS = [
  { id: 'arrive-top-many', label: 'Many New Articles, at the top', spec: { colorScheme: 'dark', feeds: 'busy', arrivals: 'many' } },
  {
    id: 'arrive-feed-top-many',
    label: "Many New Articles, at the top of a Feed's page",
    spec: { colorScheme: 'dark', feeds: 'busy', feed: 'f1', arrivals: 'many' },
  },
  {
    id: 'arrive-top-many-remove-animations',
    label: 'Many New Articles, at the top, Remove animations',
    spec: { colorScheme: 'dark', feeds: 'busy', arrivals: 'many', reduceMotion: true },
  },
] as const satisfies readonly CatalogWorld[];

export type StreamWorldId = (typeof STREAM_WORLDS)[number]['id'];

/**
 * Far down All, nothing new (FEED-178): the list opens past two screens, as it would after a restart, so the floating
 * button is Back to top.
 */
const FAR_DOWN_OFFSET = 3000;
const farDown = { feeds: 'long', place: { listOffset: FAR_DOWN_OFFSET, articleOffset: 0 } } as const;
export const FAR_DOWN_WORLDS = [
  { id: 'far-down', label: 'Far down, nothing new', spec: { colorScheme: 'dark', ...farDown } },
  { id: 'far-down-light', label: 'Far down, light', spec: { colorScheme: 'light', ...farDown } },
  { id: 'far-down-largest-font', label: 'Far down, largest font size', spec: { colorScheme: 'dark', fontScale: 2, ...farDown } },
] as const satisfies readonly CatalogWorld[];

export type FarDownWorldId = (typeof FAR_DOWN_WORLDS)[number]['id'];


/** Adding a Feed (FEE-23). */
export const ADD_FEED_WORLDS = [
  { id: 'add-idle', label: 'Add a Feed', spec: { colorScheme: 'dark', section: 'add-feed' } },
  { id: 'add-idle-light', label: 'Add a Feed, light', spec: { colorScheme: 'light', section: 'add-feed' } },
  // The idle sheet's list of what it can add, at the largest font size: it scrolls inside the sheet (FEED-207, Q16).
  { id: 'add-idle-largest-font', label: 'Add a Feed, idle, largest font size', spec: { colorScheme: 'dark', section: 'add-feed', fontScale: 2 } },
  // Previewing before adding (FEED-208): on its way, a site's, an account's, and a Feed with no Articles yet.
  { id: 'add-looking', label: 'Looking for the Feed', spec: { colorScheme: 'dark', section: 'add-feed', addFeed: 'looking' } },
  { id: 'add-preview', label: 'A site’s preview', spec: { colorScheme: 'dark', section: 'add-feed', addFeed: 'preview' } },
  { id: 'add-preview-light', label: 'A site’s preview, light', spec: { colorScheme: 'light', section: 'add-feed', addFeed: 'preview' } },
  { id: 'add-preview-untitled', label: 'An account’s preview', spec: { colorScheme: 'dark', section: 'add-feed', addFeed: 'preview-untitled' } },
  { id: 'add-preview-empty', label: 'A preview with no posts yet', spec: { colorScheme: 'light', section: 'add-feed', addFeed: 'preview-empty' } },
  {
    id: 'add-preview-largest-font',
    label: 'A site’s preview, largest font size',
    spec: { colorScheme: 'dark', section: 'add-feed', addFeed: 'preview', fontScale: 2 },
  },
  { id: 'add-busy', label: 'Adding', spec: { colorScheme: 'dark', section: 'add-feed', addFeed: 'busy' } },
  // A site with several feeds (FEED-210): its first previewed, another chosen, one on its way, one failed, and its menu open.
  { id: 'add-site', label: 'A site’s first of several feeds', spec: { colorScheme: 'dark', section: 'add-feed', addFeed: 'site' } },
  { id: 'add-site-light', label: 'A site’s first feed, light', spec: { colorScheme: 'light', section: 'add-feed', addFeed: 'site' } },
  { id: 'add-site-other', label: 'Another of a site’s feeds', spec: { colorScheme: 'dark', section: 'add-feed', addFeed: 'site-other' } },
  { id: 'add-site-picking', label: 'Another feed on its way', spec: { colorScheme: 'dark', section: 'add-feed', addFeed: 'site-picking' } },
  { id: 'add-site-failed', label: 'Another feed failed', spec: { colorScheme: 'light', section: 'add-feed', addFeed: 'site-failed' } },
  { id: 'add-site-menu', label: 'A site’s feeds, menu open', spec: { colorScheme: 'dark', section: 'add-feed', addFeed: 'site', siteMenu: true } },
  { id: 'add-site-menu-light', label: 'A site’s feeds, menu open, light', spec: { colorScheme: 'light', section: 'add-feed', addFeed: 'site', siteMenu: true } },
  // A page with no feed offers its groups of links to follow (FEED-228): three, one, the largest font, and its preview.
  { id: 'add-choose-links', label: 'A page’s links to choose', spec: { colorScheme: 'dark', section: 'add-feed', addFeed: 'choose-links' } },
  { id: 'add-choose-links-light', label: 'A page’s links to choose, light', spec: { colorScheme: 'light', section: 'add-feed', addFeed: 'choose-links' } },
  { id: 'add-choose-links-one', label: 'A page with one group of links', spec: { colorScheme: 'light', section: 'add-feed', addFeed: 'choose-links-one' } },
  {
    id: 'add-choose-links-largest-font',
    label: 'A page’s links to choose, largest font size',
    spec: { colorScheme: 'dark', section: 'add-feed', addFeed: 'choose-links', fontScale: 2 },
  },
  { id: 'add-preview-page', label: 'A page’s preview, by its links', spec: { colorScheme: 'dark', section: 'add-feed', addFeed: 'preview-page' } },
  { id: 'add-no-feed', label: 'No feed found', spec: { colorScheme: 'light', section: 'add-feed', addFeed: 'no-feed-found' } },
  { id: 'add-not-a-feed', label: 'Not a feed', spec: { colorScheme: 'dark', section: 'add-feed', addFeed: 'not-a-feed' } },
  { id: 'add-unreachable', label: 'Unreachable', spec: { colorScheme: 'light', section: 'add-feed', addFeed: 'unreachable' } },
  // Text that isn't an address, a name say, is this error: Add a Feed doesn't search (FEE-96).
  { id: 'add-invalid', label: 'Not an address', spec: { colorScheme: 'dark', section: 'add-feed', addFeed: 'invalid-url' } },
  // Past the User's allowance of adds (T60): nothing was fetched.
  { id: 'add-limited', label: 'Too many adds', spec: { colorScheme: 'light', section: 'add-feed', addFeed: 'limited' } },
  // A fediverse handle its instance has no account for (FEED-181).
  { id: 'add-handle-not-found', label: 'No account for that handle', spec: { colorScheme: 'dark', section: 'add-feed', addFeed: 'handle-not-found' } },
  {
    id: 'add-site-largest-font',
    label: 'A site’s feeds, largest font size',
    spec: { colorScheme: 'dark', section: 'add-feed', addFeed: 'site', fontScale: 2 },
  },
] as const satisfies readonly CatalogWorld[];

export type AddFeedWorldId = (typeof ADD_FEED_WORLDS)[number]['id'];

/** The Reading view (FEE-23). */
export const READING_WORLDS = [
  { id: 'reading-dark', label: 'Reading, dark', spec: { colorScheme: 'dark', section: 'article' } },
  { id: 'reading-opening', label: 'Opening, before the text arrives', spec: { colorScheme: 'dark', section: 'article', article: 'loading-with-title' } },
  { id: 'reading-linked', label: 'Opened from a link, before it arrives', spec: { colorScheme: 'light', section: 'article', article: 'loading' } },
  { id: 'reading-light', label: 'Reading, light', spec: { colorScheme: 'light', section: 'article' } },
  { id: 'reading-no-lead-image', label: 'No lead image', spec: { colorScheme: 'dark', section: 'article', article: 'no-lead-image' } },
  {
    id: 'reading-long-feed-name',
    label: 'A long Feed name',
    spec: { colorScheme: 'light', section: 'article', article: 'long-feed-name' },
  },
  { id: 'reading-several-authors', label: 'Four authors', spec: { colorScheme: 'dark', section: 'article', article: 'several-authors' } },
  { id: 'reading-no-author', label: 'No author', spec: { colorScheme: 'light', section: 'article', article: 'no-author' } },
  { id: 'reading-code', label: 'Code, dark', spec: { colorScheme: 'dark', section: 'article', article: 'code' } },
  { id: 'reading-code-light', label: 'Code, light', spec: { colorScheme: 'light', section: 'article', article: 'code' } },
  {
    id: 'reading-code-largest-font',
    label: 'Code, largest font size',
    spec: { colorScheme: 'dark', section: 'article', article: 'code', fontScale: 2 },
  },
  { id: 'reading-posts', label: 'Posts from other sites, dark', spec: { colorScheme: 'dark', section: 'article', article: 'posts' } },
  { id: 'reading-posts-light', label: 'Posts from other sites, light', spec: { colorScheme: 'light', section: 'article', article: 'posts' } },
  {
    id: 'reading-posts-largest-font',
    label: 'Posts from other sites, largest font size',
    spec: { colorScheme: 'dark', section: 'article', article: 'posts', fontScale: 2 },
  },
  { id: 'reading-videos', label: 'Videos, dark', spec: { colorScheme: 'dark', section: 'article', article: 'videos' } },
  { id: 'reading-videos-light', label: 'Videos, light', spec: { colorScheme: 'light', section: 'article', article: 'videos' } },
  {
    id: 'reading-videos-largest-font',
    label: 'Videos, largest font size',
    spec: { colorScheme: 'dark', section: 'article', article: 'videos', fontScale: 2 },
  },
  { id: 'reading-image-shapes', label: 'Images of every shape, dark', spec: { colorScheme: 'dark', section: 'article', article: 'image-shapes' } },
  { id: 'reading-image-shapes-light', label: 'Images of every shape, light', spec: { colorScheme: 'light', section: 'article', article: 'image-shapes' } },
  {
    id: 'reading-image-shapes-largest-font',
    label: 'Images of every shape, largest font',
    spec: { colorScheme: 'dark', section: 'article', article: 'image-shapes', fontScale: 2 },
  },
  { id: 'reading-omitted', label: 'A video and a table left out', spec: { colorScheme: 'dark', section: 'article', article: 'omitted' } },
  { id: 'reading-missing', label: 'Article not available', spec: { colorScheme: 'dark', section: 'article', article: 'missing' } },
  // Offline before its text arrived (FEE-32): the headline it had, and a calm line, never a blank page.
  {
    id: 'reading-offline-opening',
    label: 'Offline, before the text arrives',
    spec: { colorScheme: 'dark', section: 'article', article: 'loading-with-title', network: 'offline' },
  },
  { id: 'reading-extracting', label: 'Bringing in from the page', spec: { colorScheme: 'dark', section: 'article', article: 'extracting' } },
  { id: 'reading-unextracted', label: "Page couldn't be read", spec: { colorScheme: 'dark', section: 'article', article: 'unextracted' } },
  {
    id: 'reading-unextracted-no-image',
    label: "Page couldn't be read, no image",
    spec: { colorScheme: 'dark', section: 'article', article: 'unextracted-no-image' },
  },
  {
    id: 'reading-unextracted-light',
    label: "Page couldn't be read, light",
    spec: { colorScheme: 'light', section: 'article', article: 'unextracted' },
  },
  {
    id: 'reading-unextracted-largest-font',
    label: "Page couldn't be read, largest font",
    spec: { colorScheme: 'dark', section: 'article', article: 'unextracted', fontScale: 2 },
  },
  {
    id: 'reading-largest-font',
    label: 'Reading, largest font size',
    spec: { colorScheme: 'dark', section: 'article', fontScale: 2 },
  },
  // An untitled post (FEED-180): no headline, its photo, then its words and a link.
  { id: 'reading-untitled', label: 'A post with no title, dark', spec: { colorScheme: 'dark', section: 'article', article: 'untitled' } },
  { id: 'reading-untitled-light', label: 'A post with no title, light', spec: { colorScheme: 'light', section: 'article', article: 'untitled' } },
  {
    id: 'reading-untitled-largest-font',
    label: 'A post with no title, largest font size',
    spec: { colorScheme: 'dark', section: 'article', article: 'untitled', fontScale: 2 },
  },
] as const satisfies readonly CatalogWorld[];

export type ReadingWorldId = (typeof READING_WORLDS)[number]['id'];

/** The account circle and the Account sheet (FEE-35, P17, D17). */
export const ACCOUNT_WORLDS = [
  { id: 'account-circle-dark', label: 'Account circle, dark', spec: { colorScheme: 'dark', feeds: 'some' } },
  { id: 'account-circle-light', label: 'Account circle, light', spec: { colorScheme: 'light' } },
  { id: 'account-sheet', label: 'Account sheet', spec: { colorScheme: 'dark', feeds: 'some', accountSheet: 'open' } },
  {
    id: 'account-signing-out',
    label: 'Signing out',
    spec: { colorScheme: 'dark', feeds: 'some', accountSheet: 'open', signOut: 'busy' },
  },
  {
    id: 'account-no-server',
    label: 'Sign out with no server',
    spec: { colorScheme: 'dark', accountSheet: 'open', signOut: 'no-server' },
  },
  {
    id: 'account-no-name',
    label: 'No name from Google',
    spec: { colorScheme: 'light', feeds: 'some', accountSheet: 'open', account: 'no-name' },
  },
  {
    id: 'account-largest-font',
    label: 'Account sheet, largest font size',
    spec: { colorScheme: 'dark', feeds: 'some', accountSheet: 'open', fontScale: 2 },
  },
  {
    id: 'account-remove-animations',
    label: 'Account sheet, Remove animations',
    spec: { colorScheme: 'dark', feeds: 'some', accountSheet: 'open', reduceMotion: true },
  },
  // Deleting the Account (FEE-36, P18). The confirmation is Android's own dialog, opened from the sheet.
  { id: 'account-delete-confirm', label: 'Delete account, confirming', spec: { colorScheme: 'dark', feeds: 'some', accountSheet: 'open' } },
  {
    id: 'account-deleting',
    label: 'Deleting the Account',
    spec: { colorScheme: 'dark', feeds: 'some', accountSheet: 'open', deleteAccount: 'busy' },
  },
  {
    id: 'account-delete-failed',
    label: 'Deleting failed',
    spec: { colorScheme: 'light', feeds: 'some', accountSheet: 'open', deleteAccount: 'failed' },
  },
  // The Theme (FEED-191, D71): the row shows your choice, and Theme opens Android's choice of three.
  { id: 'account-theme-light', label: 'Theme, Light chosen', spec: { colorScheme: 'light', feeds: 'some', accountSheet: 'open', theme: 'light' } },
  { id: 'account-theme-dark', label: 'Theme, Dark chosen', spec: { colorScheme: 'dark', feeds: 'some', accountSheet: 'open', theme: 'dark' } },
  {
    id: 'account-theme-choosing',
    label: 'Choosing the Theme',
    spec: { colorScheme: 'dark', feeds: 'some', accountSheet: 'open', themeDialog: 'open' },
  },
  {
    id: 'account-theme-choosing-light',
    label: 'Choosing the Theme, Light chosen',
    spec: { colorScheme: 'light', feeds: 'some', accountSheet: 'open', theme: 'light', themeDialog: 'open' },
  },
  {
    id: 'account-theme-largest-font',
    label: 'Choosing the Theme, largest font size',
    spec: { colorScheme: 'dark', feeds: 'some', accountSheet: 'open', themeDialog: 'open', fontScale: 2 },
  },
] as const satisfies readonly CatalogWorld[];

export type AccountWorldId = (typeof ACCOUNT_WORLDS)[number]['id'];


/** A Feed that has stopped updating (FEE-126): The Verge's chip carries a badge once it has failed for a day. */
export const NOT_UPDATING_WORLDS = [
  { id: 'not-updating', label: 'Failing for a day', spec: { colorScheme: 'dark', feeds: 'some', failing: 'day' } },
  { id: 'not-updating-light', label: 'Failing for a day, light', spec: { colorScheme: 'light', feeds: 'some', failing: 'day' } },
  { id: 'not-updating-recent', label: 'Failing for an hour: no badge yet', spec: { colorScheme: 'dark', feeds: 'some', failing: 'recent' } },
  { id: 'not-updating-chosen', label: 'Failing for a day, its chip chosen', spec: { colorScheme: 'dark', feeds: 'some', failing: 'day', feed: 'f1' } },
  // Its page (FEE-127): the notice says since when and why, above its Articles.
  { id: 'not-updating-page-light', label: 'Its page, light', spec: { colorScheme: 'light', feeds: 'some', failing: 'day', feed: 'f1' } },
  { id: 'not-updating-page-no-site', label: 'Its page, no site address', spec: { colorScheme: 'dark', feeds: 'some', failing: 'day', feed: 'f1', failingSite: 'none' } },
  { id: 'not-updating-page-empty', label: 'Its page, no Articles yet', spec: { colorScheme: 'dark', feeds: 'some', chips: 'many', failing: 'day', feed: 'f4' } },
  {
    id: 'not-updating-page-largest-font',
    label: 'Its page, largest font size',
    spec: { colorScheme: 'dark', feeds: 'some', failing: 'day', feed: 'f1', fontScale: 2 },
  },
  // Try again (FEE-128): under way; or, tapped in the gallery, failing again with a new reason, or working.
  { id: 'not-updating-trying', label: 'Its page, trying again', spec: { colorScheme: 'dark', feeds: 'some', failing: 'day', feed: 'f1', tryAgain: 'busy' } },
  { id: 'not-updating-try-fails', label: 'Its page, Try again fails', spec: { colorScheme: 'dark', feeds: 'some', failing: 'day', feed: 'f1' } },
  { id: 'not-updating-try-works', label: 'Its page, Try again works', spec: { colorScheme: 'light', feeds: 'some', failing: 'day', feed: 'f1', tryAgain: 'works' } },
  {
    id: 'not-updating-largest-font',
    label: 'Failing for a day, largest font size',
    spec: { colorScheme: 'dark', feeds: 'some', failing: 'day', fontScale: 2 },
  },
] as const satisfies readonly CatalogWorld[];

export type NotUpdatingWorldId = (typeof NOT_UPDATING_WORLDS)[number]['id'];

/** New address, on The Verge's not-updating page (FEE-129): the sheet open, at each step. */
const MOVING = { feeds: 'some', failing: 'day', feed: 'f1' } as const;
export const NEW_ADDRESS_WORLDS = [
  { id: 'new-address', label: 'New address', spec: { colorScheme: 'dark', ...MOVING } },
  { id: 'new-address-light', label: 'New address, light', spec: { colorScheme: 'light', ...MOVING } },
  // The feed found at the new address, to check before moving it there (FEED-211).
  { id: 'new-address-preview', label: 'The feed found, previewed', spec: { colorScheme: 'dark', ...MOVING, newAddress: 'preview' } },
  { id: 'new-address-busy', label: 'Checking', spec: { colorScheme: 'dark', ...MOVING, newAddress: 'busy' } },
  { id: 'new-address-choose', label: 'Choose a feed', spec: { colorScheme: 'dark', ...MOVING, newAddress: 'choose' } },
  { id: 'new-address-not-a-feed', label: 'Not a feed', spec: { colorScheme: 'light', ...MOVING, newAddress: 'not-a-feed' } },
  // Tapped in the gallery: another Feed uses the address, so it opens instead.
  { id: 'new-address-already', label: 'Another Feed’s address', spec: { colorScheme: 'dark', ...MOVING, newAddress: 'already' } },
  { id: 'new-address-largest-font', label: 'Choose a feed, largest font size', spec: { colorScheme: 'dark', ...MOVING, newAddress: 'choose', fontScale: 2 } },
] as const satisfies readonly CatalogWorld[];

export type NewAddressWorldId = (typeof NEW_ADDRESS_WORLDS)[number]['id'];

/** A Return lights its chip (FEE-157): full strength, "new post", first in the row on All. */
export const RETURN_WORLDS = [
  { id: 'return-dark', label: 'A Return, dark', spec: { colorScheme: 'dark', feeds: 'some', returned: ['f3'] } },
  { id: 'return-light', label: 'A Return, light', spec: { colorScheme: 'light', feeds: 'some', returned: ['f3'] } },
  { id: 'return-failing', label: 'A Return on a failing Feed', spec: { colorScheme: 'dark', feeds: 'some', failing: 'day', returned: ['f1'] } },
  { id: 'return-chosen', label: 'A Return, its chip chosen', spec: { colorScheme: 'dark', feeds: 'some', returned: ['f3'], feed: 'f3' } },
  { id: 'returns-several', label: 'Several Returns', spec: { colorScheme: 'dark', feeds: 'some', chips: 'many', returned: ['f6', 'f3'] } },
  { id: 'return-largest-font', label: 'A Return, largest font size', spec: { colorScheme: 'dark', feeds: 'some', returned: ['f3'], fontScale: 2 } },
  { id: 'return-remove-animations', label: 'A Return, Remove animations', spec: { colorScheme: 'dark', feeds: 'some', returned: ['f3'], reduceMotion: true } },
] as const satisfies readonly CatalogWorld[];

export type ReturnWorldId = (typeof RETURN_WORLDS)[number]['id'];
