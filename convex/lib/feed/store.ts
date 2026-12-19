import { htmlToBlocks, NO_BASE, type Block, type ParsedBlock, type ParsedContent } from './blocks';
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

/** The start of an Article's words, as plain text, ending at a word: an untitled Article's row shows it (FEED-179). */
function rowText(blocks: ParsedBlock[]): string {
  const words: string[] = [];
  let length = 0;
  for (const block of blocks) {
    const runs =
      block.type === 'paragraph' || block.type === 'heading' ? [block.spans] : block.type === 'list' ? block.items : block.type === 'quote' ? block.paragraphs : [];
    for (const spans of runs) {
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
  if (!article.html) return subtitleOnly(article);
  try {
    return htmlToBlocks(article.html, article.link ?? NO_BASE);
  } catch {
    // One Article's broken markup costs only its own text.
    return subtitleOnly(article);
  }
}

/**
 * Newest first, each guid once, with bodies until the fetch's size budget runs out. Their videos still need
 * `withVideos` before they're stored (FEED-222).
 */
export function articlesToStore(articles: ParsedArticle[], budget = MAX_FETCH_SIZE) {
  const seen = new Set<string>();
  let size = 0;
  return articles.flatMap(({ html: _html, ...fields }, i) => {
    if (seen.has(fields.guid)) return [];
    seen.add(fields.guid);
    let body = content(articles[i]);
    // An untitled Article's row shows the start of its text where a title would go (FEED-179).
    const text = fields.title ? undefined : rowText(body.blocks) || undefined;
    // The Article's own lead image, else the first image in its text.
    const firstImage = body.blocks.find((block) => block.type === 'image');
    const fallback = firstImage?.type === 'image' && firstImage.src.length <= MAX_IMAGE_URL ? firstImage.src : undefined;
    const imageUrl = fields.imageUrl ?? fallback;
    const bodySize = JSON.stringify(body).length;
    if (size + bodySize > budget) body = subtitleOnly(articles[i]);
    else size += bodySize;
    // Summary only, but with a page to read: its page is read after it's stored (T8).
    const extraction = !articles[i].html && fields.link ? { extraction: 'pending' as const } : {};
    return [{ ...fields, ...(imageUrl ? { imageUrl } : {}), ...(text ? { text } : {}), ...body, ...extraction }];
  });
}
