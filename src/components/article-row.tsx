import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useEffect, useRef, type Ref } from 'react';
import { Pressable, View } from 'react-native';

import { AppText } from '@/components/app-text';
import { FeedIcon } from '@/components/feed-icon';
import { IN_SCROLLER_PRESS_DELAY } from '@/components/press-delay';
import { useEnvironment } from '@/environment';
import { usePrefetchArticle, type ArticleRow as Row } from '@/feeds/feeds-data';
import { byline, publishedAgo } from '@/feeds/format';
import { recordOrigin, registerRow } from '@/navigation/article-origin';
import { rectOf, type ViewRef } from '@/navigation/measure';
import { isBriefRow, READ_IMAGE_OPACITY, rowClass } from '@/components/article-row-style';
import { PICTURE_CORNER } from '@/theme/depth';
import { motion } from '@/theme/motion';
import { themes } from '@/theme/tokens';

/**
 * The lead image's side (FEE-132): a fixed square beside the title. It grows with the font size only so far, since
 * the words are what large text is for (Q16): at the largest size a square that grew as much left the title two words
 * a line.
 */
const IMAGE = 96;
const IMAGE_MAX = 120;
/** A title's lines at the usual size (FEE-132). */
const TITLE_LINES = 3;
/** A Brief's lines (D80): enough to say what it points to. */
const BRIEF_LINES = 2;
const FAVICON = 16;
/** How far the title's first line sits below its line box's top, at the reading size. */
const TITLE_LEAD = 4;

/**
 * What a row shows (P12, FEE-132): the meta line across the top; under it, the title (three lines at most) and the
 * byline beside the lead image, a square level with the title's first line. Each part has one voice (Q29): muted
 * sans meta, the title in Literata, a full-strength sans byline. The Subtitle is the Reading view's, not the row's.
 * `feedNamed` off leaves the Feed's name out where a chip already names it (P20). Opening an Article draws a copy
 * of it to grow from (FEE-114), with `image` "space" while its image travels on its own, so its words wrap exactly
 * as the row's did. A Brief in All is only its meta line and its words (D80).
 */

/**
 * The row's title: three lines at most, more as the text grows, so large text never cuts a headline short (Q16). An
 * untitled Article shows its own words there instead, in the author's small voice, so a post never reads as a
 * headline (FEED-179, Q29), and so does a Brief, titled or not, in two lines (D80).
 */
function RowWords({ article, brief }: { article: Row; brief: boolean }) {
  const { fontScale } = useEnvironment();
  return (
    <AppText
      variant={brief || article.title === undefined ? 'summary' : 'reading'}
      numberOfLines={Math.round((brief ? BRIEF_LINES : TITLE_LINES) * fontScale)}
      className={article.read ? 'text-text-muted' : 'text-text'}
    >
      {article.title ?? article.text}
    </AppText>
  );
}

/**
 * A blur of the picture's colours while it loads, cropped as it will be, which the picture dissolves over when it
 * arrives (FEE-167); at once with Remove animations. Nothing without a thumbhash.
 */
function blurUntilLoaded(thumbhash: string | undefined, reduceMotion: boolean) {
  if (!thumbhash) return { transition: null };
  return { placeholder: { thumbhash }, placeholderContentFit: 'cover' as const, transition: reduceMotion ? null : motion.thumbnailArrive };
}
export function ArticleRowContent({
  article,
  feedNamed,
  image = 'show',
  thumbRef,
}: {
  article: Row;
  feedNamed: boolean;
  image?: 'show' | 'space';
  thumbRef?: Ref<ViewRef>;
}) {
  const { fontScale, now, reduceMotion } = useEnvironment();
  const ago = publishedAgo(article.publishedAt, now());
  const brief = isBriefRow(article, feedNamed);
  const credit = brief ? undefined : byline(article.authors);
  const side = Math.min(IMAGE * fontScale, IMAGE_MAX);
  return (
    <View className="flex-1 gap-inside">
      <View className="flex-row items-center gap-related">
        {/* Keyed by favicon, so a failed load never carries over to another Feed's row. */}
        <FeedIcon
          key={article.faviconUrl ?? article.feedTitle}
          url={article.faviconUrl}
          title={article.feedTitle}
          size={FAVICON}
          testID="row-favicon"
        />
        {feedNamed ? (
          <AppText testID="row-feed-name" variant="label" className="shrink text-text-muted" numberOfLines={1}>
            {article.feedTitle}
          </AppText>
        ) : null}
        <AppText variant="label" className="text-text-muted">
          {ago}
        </AppText>
      </View>
      <View className="flex-row items-start gap-group">
        <View className="flex-1 gap-inside">
          <RowWords article={article} brief={brief} />
          {/* Who wrote it, where you decide whether to open it (FEE-41). */}
          {credit ? (
            <AppText variant="label" className={article.read ? 'text-text-muted' : 'text-text'} numberOfLines={1}>
              {credit}
            </AppText>
          ) : null}
        </View>
        {article.imageUrl && !brief ? (
          <View
            ref={thumbRef}
            testID="row-image-frame"
            // Only the space, while the image travels on its own: nothing to see where it was.
            className={image === 'show' ? 'bg-surface' : undefined}
            // Its top level with the title's first line, not the line box above it.
            style={{ width: side, height: side, marginTop: TITLE_LEAD * fontScale, borderRadius: PICTURE_CORNER, overflow: 'hidden' }}
          >
            {image === 'show' ? (
              <Image
                testID="row-image"
                source={{ uri: article.imageUrl }}
                accessible={false}
                contentFit="cover"
                {...blurUntilLoaded(article.thumbhash, reduceMotion)}
                recyclingKey={article.id}
                style={{ width: side, height: side, opacity: article.read ? READ_IMAGE_OPACITY : 1 }}
              />
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

/**
 * One Article in a list (P12). Opening it is its one action: Save and Done are gone (FEE-95). Tapped, it
 * notes where it is for the Reading view to grow from, and stays findable while mounted so going back can
 * shrink into it (FEE-114).
 */
export function ArticleRow({ article, feedNamed }: { article: Row; feedNamed: boolean }) {
  const { colorScheme, reduceMotion, now } = useEnvironment();
  const theme = themes[colorScheme];
  const brief = isBriefRow(article, feedNamed);
  const rowRef = useRef<ViewRef>(null);
  const thumbRef = useRef<ViewRef>(null);
  const prefetch = usePrefetchArticle();
  const router = useRouter();
  useEffect(
    () =>
      registerRow(article.id, () => {
        const row = rectOf(rowRef.current);
        return row ? { row, thumb: rectOf(thumbRef.current) } : undefined;
      }),
    [article.id],
  );
  const label = [
    // An untitled Article is read as its words (FEED-179).
    article.title ?? article.text,
    brief ? undefined : byline(article.authors),
    feedNamed ? article.feedTitle : undefined,
    publishedAgo(article.publishedAt, now()),
    article.read ? 'Read' : undefined,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <Pressable
      ref={rowRef}
      role="link"
      aria-label={label}
      // The list scrolls: a scroll that starts on a row neither lights it nor loads its Article (FEE-147).
      unstable_pressDelay={IN_SCROLLER_PRESS_DELAY}
      // Touching the row starts loading its Article, a moment before the tap lands (FEE-114).
      onPressIn={() => prefetch(article.id)}
      onPress={() => {
        // With Remove animations on, the Reading view just appears (Q17): nothing to grow from.
        if (!reduceMotion) recordOrigin(article, feedNamed);
        router.push(`/article/${article.id}`);
      }}
      android_ripple={{ color: theme.surface }}
      className={rowClass(brief)}
    >
      <ArticleRowContent article={article} feedNamed={feedNamed} thumbRef={thumbRef} />
    </Pressable>
  );
}
