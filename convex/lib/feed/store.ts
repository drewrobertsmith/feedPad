import { htmlToBlocks, NO_BASE, type Block, type ParsedBlock, type ParsedContent, type Span } from './blocks';
import { MAX_IMAGE_URL, type ParsedArticle } from './parse';

/**
 * The stored JSON of one fetch's Article bodies, in characters. At most three bytes a
 * character, it keeps `store` well under Convex's 16 MiB argument and write limits; older
 * Articles past it keep only their Subtitle.
 */
export const MAX_FETCH_SIZE = 4_000_000;

/**
 * The most of an untitled Article's text its row keeps (FEED-179): more than its lines show at the largest font, so
 * the row, not the server, decides where it ends.
 */
export const MAX_TEXT = 300;

/**
 * The most text a Brief has. Techmeme's and Quick Posts' run to about 550 characters; the shortest cut-off excerpts
 * sites give for a whole Article start at about 620, and those must stay Articles.
 */
const MAX_BRIEF = 600;

/** The runs of text in a block; a picture, a video, code or an embedded post has none. */
function runsOf(block: ParsedBlock): Span[][] {
  if (block.type === 'paragraph' || block.type === 'heading') return [block.spans];
  if (block.type === 'list') return block.items;
  return block.type === 'quote' ? block.paragraphs : [];
}

/** Whether two addresses are one site: the same host, or one a part of the other (`www.`, `blog.`). */
function sameSite(a: string, b: string): boolean {
  const [x, y] = [a, b].map((url) => new URL(url).hostname.replace(/^www\./, ''));
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
}

/**
 * Whether an Article is a Brief: a post with no title, or a short one with a link to another site. Told from the post
 * itself, never its site, so any link blog's posts are.
 */
function isBrief(article: ParsedArticle, body: ParsedContent): boolean {
  if (!article.title) return true;
  const blocks = article.description ? htmlContent(article.description, article)?.blocks ?? [] : body.blocks;
  const spans = blocks.flatMap(runsOf).flat();
  if (spans.reduce((length, span) => length + span.text.length, 0) > MAX_BRIEF) return false;
  const links = [...spans.flatMap((span) => span.href ?? []), ...blocks.flatMap((block) => (block.type === 'post' ? block.url : []))];
  return links.some((link) => !article.link || !sameSite(link, article.link));
}

/** The start of an Article's words, as plain text, ending at a word: an untitled Article's row shows it (FEED-179). */
function rowText(blocks: ParsedBlock[]): string {
  const words: string[] = [];
  let length = 0;
  for (const block of blocks) {
    for (const spans of runsOf(block)) {
      for (const word of spans.map((span) => span.text).join('').split(/\s+/)) {
        if (!word) continue;
        if (length + word.length + (words.length ? 1 : 0) > MAX_TEXT) return words.join(' ');
        length += word.length + (words.length ? 1 : 0);
        words.push(word);
      }
    }
  }
  return words.join(' ');
}

/** An Article's Subtitle as its only content. */
function subtitleOnly(article: ParsedArticle): ParsedContent {
  const blocks: Block[] = article.subtitle ? [{ type: 'paragraph', spans: [{ text: article.subtitle }] }] : [];
  return { blocks, omitted: [] };
}

/** An Article's content: the Feed's full text when it has it (T8), else its Subtitle. */
function content(article: ParsedArticle): ParsedContent {
  return (article.html && htmlContent(article.html, article)) || subtitleOnly(article);
}

/** HTML from an Article's feed as content, or undefined when it can't be read: broken markup costs only its own text. */
function htmlContent(html: string, { link }: ParsedArticle): ParsedContent | undefined {
  try {
    return htmlToBlocks(html, link ?? NO_BASE);
  } catch {
    return undefined;
  }
}

/**
 * Newest first, each guid once, with bodies until the fetch's size budget runs out. Their videos still need
 * `withVideos` before they're stored (FEED-222).
 */
export function articlesToStore(articles: ParsedArticle[], budget = MAX_FETCH_SIZE) {
  const seen = new Set<string>();
  let size = 0;
  return articles.flatMap(({ html: _html, description: _description, ...fields }, i) => {
    if (seen.has(fields.guid)) return [];
    seen.add(fields.guid);
    let body = content(articles[i]);
    // An untitled Article's row shows the start of its text where a title would go (FEED-179).
    const text = fields.title ? undefined : rowText(body.blocks) || undefined;
    const brief = isBrief(articles[i], body);
    // The Article's own lead image, else the first image in its text.
    const firstImage = body.blocks.find((block) => block.type === 'image');
    const fallback = firstImage?.type === 'image' && firstImage.src.length <= MAX_IMAGE_URL ? firstImage.src : undefined;
    const imageUrl = fields.imageUrl ?? fallback;
    const bodySize = JSON.stringify(body).length;
    if (size + bodySize > budget) body = subtitleOnly(articles[i]);
    else size += bodySize;
    // Summary only, but with a page to read: its page is read after it's stored (T8).
    const extraction = !articles[i].html && fields.link ? { extraction: 'pending' as const } : {};
    return [{ ...fields, ...(imageUrl ? { imageUrl } : {}), ...(text ? { text } : {}), ...(brief ? { brief: true as const } : {}), ...body, ...extraction }];
  });
}
