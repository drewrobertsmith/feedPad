/** Where a site's name ends and its tagline begins: " – ", " | ", ": " and the like. */
const TAGLINE = /\s[-|–—:·]\s|:\s/;
/** Where a name ends and its byline begins: "Stratechery by Ben Thompson". */
const BYLINE = /\sby\s/i;

/** A site's name before its tagline ("Blog – Notes on things" → "Blog"). */
export function beforeTagline(site: string): string {
  return site.split(TAGLINE)[0];
}

/** Where a page's title names its site: "Leo's Steaks Review - Chicago - The Infatuation". Never a colon, which headlines use. */
const SITE_NAMED = /\s[-|–—·]\s/;

/** A page's title before it names its site (FEED-231), so an Article's headline stays whole; one that would cut to nothing is kept. */
export function beforeSiteName(title: string): string {
  return title.split(SITE_NAMED)[0].trim() || title;
}

/** A name before its byline ("Stratechery by Ben Thompson" → "Stratechery"). */
export function beforeByline(name: string): string {
  return name.split(BYLINE)[0];
}

/**
 * The name a page's <title> gives a site (FEE-89): the part before its tagline and byline, so "Pluralistic:
 * Daily links from…" names "Pluralistic". A title with neither is kept whole, and so is one that would cut to
 * nothing. Name matching (`nameForms`, FEE-80) cuts the same way, so what's matched and what's shown agree.
 */
export function nameFromTitle(title: string): string {
  const name = beforeByline(beforeTagline(title)).trim();
  return name || title;
}

/** What sits between a page's section and its site's name: "Quick Posts | The Verge". */
const SECTION_SEPARATORS = ['|', '–', '—', '-', '·'];

/** A handle leading a feed's title, and what separates it from the name after it: "@jane.example.com - ". */
const LEADING_HANDLE = /^@\S+\s[-|–—:·]\s/;

/** A feed's title less a handle leading it, which is never part of a name. */
function ownTitle(feedTitle: string): string {
  return feedTitle.replace(LEADING_HANDLE, '').trim() || feedTitle;
}

/** How a feed is linked to its site: by one page of it, a profile, rather than its homepage (FEED-181). */
type Linked = { ofOnePage?: boolean };

/**
 * A profile's feed (FEED-181): it links to one page of its site, not its homepage, and its title doesn't name the site
 * at all. Its title is the person's name: "Casey Liss", on Mastodon.social.
 */
function isProfileFeed(siteName: string | undefined, feedTitle: string, { ofOnePage = false }: Linked): boolean {
  const title = ownTitle(feedTitle).trim().toLowerCase();
  return ofOnePage && !!siteName && title !== '' && !title.includes(siteName.toLowerCase());
}

/** A new Feed's picture (FEED-181): a profile's feed by its own image, the person's avatar, when it has one; any other by its site's icon. */
export function feedPicture(
  siteName: string | undefined,
  feedTitle: string,
  { ofOnePage, siteIcon, feedImage }: Linked & { siteIcon?: string; feedImage?: string },
): string | undefined {
  return isProfileFeed(siteName, feedTitle, { ofOnePage }) && feedImage ? feedImage : siteIcon;
}

/**
 * A Feed's name (FEED-187): its site's, unless its feed names a part of that site the way pages do, "<section> |
 * <site>" ("Quick Posts | The Verge"), when the feed's own title names it whole, so two Feeds from one site differ.
 * A feed title that only adds to the site's name after it ("Margelo Blog", "Site – a tagline"), or that starts with
 * it ("The Verge - Full RSS for subscribers | The Verge"), says nothing more.
 * A profile's feed is named by its own title, the person's ("Casey Liss" on Mastodon.social), so two accounts on one
 * instance differ (FEED-181). A handle leading a feed's title is never part of its name, so a Bluesky account's
 * "@jane.example.com - Jane Example" names "Jane Example", and keeps naming it at every fetch.
 * With no site name, the feed's own title names it (T21).
 */
export function feedName(siteName: string | undefined, feedTitle: string, linked: Linked = {}): string {
  const own = ownTitle(feedTitle);
  if (!siteName) return own;
  const title = own.toLowerCase();
  const site = siteName.toLowerCase();
  if (!title.trim()) return siteName;
  if (isProfileFeed(siteName, feedTitle, linked)) return own;
  const names = SECTION_SEPARATORS.some((separator) => {
    const ending = ` ${separator} ${site}`;
    if (!title.endsWith(ending)) return false;
    const section = title.slice(0, -ending.length).trim();
    // A "section" that starts with the site's name is the site's own feed, described (FEED-188).
    return section !== '' && !section.startsWith(site);
  });
  return names ? own : siteName;
}
