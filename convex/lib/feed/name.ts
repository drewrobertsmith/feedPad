/** Where a site's name ends and its tagline begins: " – ", " | ", ": " and the like. */
const TAGLINE = /\s[-|–—:·]\s|:\s/;
/** Where a name ends and its byline begins: "Stratechery by Ben Thompson". */
const BYLINE = /\sby\s/i;

/** A site's name before its tagline ("Blog – Notes on things" → "Blog"). */
export function beforeTagline(site: string): string {
  return site.split(TAGLINE)[0];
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

/**
 * A Feed's name (FEED-187): its site's, unless its feed names a part of that site the way pages do, "<section> |
 * <site>" ("Quick Posts | The Verge"), when the feed's own title names it whole, so two Feeds from one site differ.
 * A feed title that only adds to the site's name after it ("Margelo Blog", "Site – a tagline"), or that starts with
 * it ("The Verge - Full RSS for subscribers | The Verge"), says nothing more.
 * With no site name, the feed's own title names it (T21).
 */
export function feedName(siteName: string | undefined, feedTitle: string): string {
  if (!siteName) return feedTitle;
  const title = feedTitle.toLowerCase();
  const site = siteName.toLowerCase();
  const names = SECTION_SEPARATORS.some((separator) => {
    const ending = ` ${separator} ${site}`;
    if (!title.endsWith(ending)) return false;
    const section = title.slice(0, -ending.length).trim();
    // A "section" that starts with the site's name is the site's own feed, described (FEED-188).
    return section !== '' && !section.startsWith(site);
  });
  return names ? feedTitle : siteName;
}
