import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { AppSymbol } from '@/components/app-symbol';
import { AppText } from '@/components/app-text';
import { useEnvironment } from '@/environment';
import type { Block } from '@/feeds/feeds-data';
import { openLink } from '@/feeds/open-link';
import { spacing } from '@/theme/spacing';
import { themes } from '@/theme/tokens';

/** The glyph beside a post's source, at the label's size: it opens elsewhere. */
const OPENS = 14;

type Post = Extract<Block, { type: 'post' }>;

/**
 * A post from another site, embedded in an Article (FEE-151). It reads in place like a quote, and under it one quiet
 * line says whose it is and where: the author in the text colour, then their handle on the site, muted, then a small
 * open-elsewhere glyph. The whole line is the way to the post, opened over the app (Q8). The site is named as its brand
 * guide asks, in words: no logo, no brand colour. A post whose embed carries no words (Instagram's) says only where
 * it is. `children` draws the post's paragraphs, as a quote's.
 */
export function PostBlock({ post, children }: { post: Post; children: ReactNode }) {
  const { colorScheme } = useEnvironment();
  const label = post.author
    ? `${post.author}, ${post.handle ? `${post.handle}, ` : ''}view on ${post.site}`
    : `View on ${post.site}`;
  return (
    <View testID="block-post" className="gap-related border-l-2 border-decor pl-group">
      {post.paragraphs.length ? (
        children
      ) : (
        <AppText variant="reading" className="text-text-muted">{`A post on ${post.site}`}</AppText>
      )}
      <Pressable
        role="link"
        aria-label={label}
        onPress={() => openLink(post.url)}
        // At least 48 tall (FEED-240), reaching further down than up, where the post's own links are.
        hitSlop={{ top: spacing.related, bottom: spacing.group, left: spacing.related, right: spacing.related }}
        className="flex-row flex-wrap items-center gap-inside self-start py-inside"
      >
        <AppText variant="label" className="text-text">
          {post.author ?? `View on ${post.site}`}
        </AppText>
        {post.author ? (
          <AppText variant="label" className="text-text-muted">
            {post.handle ? `${post.handle} on ${post.site}` : `on ${post.site}`}
          </AppText>
        ) : null}
        <AppSymbol name={{ ios: 'arrow.up.right.square', android: 'open_in_new' }} size={OPENS} tintColor={themes[colorScheme].textMuted} />
      </Pressable>
    </View>
  );
}
