# feedPad

A personal, minimal RSS reader with a place to keep articles for later. It exists to make reading websites' feeds calm and focused, without algorithms, folders or clutter.

## Language

**User**:
A person signed in to feedPad. Each User's Feeds, Saved Articles and Read state are their own.
_Avoid_: Member, subscriber, owner (when meaning any User)

**Account**:
A User's Google sign-in and everything feedPad keeps for them. Deleting an Account removes all of it.
_Avoid_: Profile, settings (when meaning the Account)

**Feed**:
One website's RSS, Atom or JSON feed that you follow; or, for a page with no feed, the groups of its links you chose to follow (FEED-228).
_Avoid_: Source, channel, subscription, site

**Not updating**:
A Feed that has failed every try for a day (FEE-126, FEE-127): its chip carries a badge, and its page says since when and why, with fixes: **Try again** (fetch it now, FEE-128), **New address** (the same Feed, with its name and Articles, at the address it moved to, FEE-129), Open site, then Remove. Its Articles stay.
_Avoid_: Broken, dead, failing (in the app's words), error

**Theme**:
Light or dark, as feedPad draws itself (D3, D71). It follows device settings unless you choose Light or Dark in the Account sheet.
_Avoid_: Appearance, mode, dark mode (as the setting's name)

**Follow device settings**:
The default Theme: feedPad is light or dark as the phone is, and changes when the phone does.
_Avoid_: System, automatic, follow the phone (in the app's words)

**Article**:
One entry published in a Feed.
_Avoid_: Item, entry, post, story

**Untitled Article**:
An Article its Feed gave no title, such as a post from a Mastodon or Bluesky account; its text is the whole Article, and its row shows its first words where a title would go. In All it's a Brief.
_Avoid_: Post, status, toot, skeet (in the app's words)

**Brief**:
An Article that points elsewhere: an Untitled Article, or a short one with a link to another site, like a link blog's post. In All it's a small row: its Feed and age, then its first two lines (D80).
_Avoid_: Quick post, link post, summary, snippet

**Handle**:
A Mastodon or other fediverse account's address, `@jane@mastodon.social` or `jane@mastodon.social`, or a Bluesky account's, `@jane.bsky.social` or `@jane.example.com` (one `@`, then a domain). Typed into Add a Feed, it follows that account: feedPad asks the account's server, or for Bluesky bsky.app, for its profile, and the Feed is named after the person (FEED-181, FEED-182). A handle is never logged.
_Avoid_: Username, account name, address (when meaning a handle)

**Preview pass**:
What a preview leaves on the server (FEED-209): the User, the feed it found, and an expiry ten minutes out. Adding that feed before then spends none of the User's allowance, since the preview already did, and uses the pass up. It holds no Articles and goes with the Account.
_Avoid_: Token, credit, voucher

**Subtitle**:
The short line a Feed gives under an Article's title.
_Avoid_: Summary, excerpt, dek, description

**Pinned**:
One of up to three Feeds you have chosen to keep first, right after All.
_Avoid_: Favorite, starred, priority

**Pinned** (the view):
Your Pinned Feeds' Articles together, newest first, chosen by the Pinned chip. A view to read, not a folder.
_Avoid_: Favorites, group, folder

**All**:
Every Article from every Feed together, newest first.
_Avoid_: Latest, stream, timeline, home, the feed

**Read**:
An Article you have opened.
_Avoid_: Seen, viewed, opened

**Return**:
A Feed's first Article after a day or more of silence (FEE-156); its chip goes to the front and shows at full strength until you read an Article from it or its window ends. Its window is the Feed's usual gap between Articles, at most two weeks, from when feedPad first stored it.
_Avoid_: Event, new post, unread, comeback

**Saved**:
An Article you have marked to read later.
_Avoid_: Bookmarked, read later list, favorite, starred

**Done**:
A Saved Article you have finished, which leaves Saved.
_Avoid_: Archived, completed, dismissed

**Reading view**:
An Article's text and images, extracted from its web page and shown in feedPad's own clean layout.
_Avoid_: Reader mode, article view, web view
