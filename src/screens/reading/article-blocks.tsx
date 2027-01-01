import { Image } from 'expo-image';
import type { ReactNode } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/app-text';
import type { Block, OmittedKind, Span } from '@/feeds/feeds-data';
import { openLink } from '@/feeds/open-link';
import { CodeBlock } from '@/screens/reading/code-block';
import { imageFrame, type ImageSize } from '@/screens/reading/image-frame';
import { LeadSlot } from '@/screens/reading/lead-slot';
import { PostBlock } from '@/screens/reading/post-block';
import { PlayingVideoProvider, VideoBlock } from '@/screens/reading/video-block';
import { useLeadDisplayed } from '@/screens/reading/lead-slot-context';
import { spacing } from '@/theme/spacing';
import { PICTURE_CORNER } from '@/theme/depth';

const OMITTED: Record<OmittedKind, string> = {
  video: 'A video isn’t shown here.',
  table: 'A table isn’t shown here.',
  embed: 'An embedded item isn’t shown here.',
  code: 'A code sample isn’t shown here.',
  other: 'The rest of this Article isn’t shown here.',
};

/** Inline spans inside one AppText. Links are underlined, not Gold (D5). */
function Spans({ spans }: { spans: Span[] }) {
  return spans.map((span, i) => {
    const style = { fontWeight: span.bold ? ('700' as const) : undefined, fontStyle: span.italic ? ('italic' as const) : undefined };
    const href = span.href;
    return href ? (
      <Text key={i} role="link" onPress={() => openLink(href)} className="text-text underline" style={style}>
        {span.text}
      </Text>
    ) : (
      <Text key={i} style={style}>
        {span.text}
      </Text>
    );
  });
}

/**
 * Frames an image at its own shape (FEE-166): across the column, but no taller than the visible height, the lead no
 * taller than `LEAD_CAP` of it; a taller image is drawn whole, narrower, centred.
 */
function ImageFrame({ size, lead, children }: { size?: ImageSize; lead: boolean; children: (aspectRatio: number) => ReactNode }) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { aspectRatio, maxWidth } = imageFrame(size, height - insets.top - insets.bottom, lead);
  return (
    <View testID="block-image-frame" className="w-full self-center" style={{ maxWidth }}>
      {children(aspectRatio)}
    </View>
  );
}

function OpenOriginal({ link }: { link: string }) {
  return (
    // One line of small text, touched at 48 (FEED-240).
    <Pressable role="link" aria-label="Open original" onPress={() => openLink(link)} hitSlop={spacing.group} className="self-start">
      <AppText variant="label" className="text-text underline">
        Open original
      </AppText>
    </Pressable>
  );
}

function BlockView({ block, link, lead, at }: { block: Block; link?: string; lead?: boolean; at: number }) {
  const leadDisplayed = useLeadDisplayed(!!lead && block.type === 'image');
  switch (block.type) {
    case 'paragraph':
      return (
        <AppText variant="reading">
          <Spans spans={block.spans} />
        </AppText>
      );
    case 'heading':
      // A section starts with more room above it than between paragraphs (D9).
      return (
        <View className="pt-group">
          <AppText variant="subhead">
            <Spans spans={block.spans} />
          </AppText>
        </View>
      );
    case 'list':
      return (
        <View className="gap-related">
          {block.items.map((item, i) => (
            <View key={i} className="flex-row gap-related">
              <AppText variant="reading" accessible={false}>
                {block.ordered ? `${i + 1}.` : '•'}
              </AppText>
              <AppText variant="reading" className="flex-1 text-text">
                <Spans spans={item} />
              </AppText>
            </View>
          ))}
        </View>
      );
    case 'quote':
      return (
        <View className="gap-related border-l-2 border-decor pl-group">
          {block.paragraphs.map((spans, i) => (
            <AppText key={i} variant="reading" className="text-text-muted">
              <Spans spans={spans} />
            </AppText>
          ))}
        </View>
      );
    case 'image':
      return (
        <View className="gap-related">
          {/* Its own shape, capped so the text starts on the first screen and no image runs past one (FEE-166). */}
          <ImageFrame size={block.width && block.height ? { width: block.width, height: block.height } : undefined} lead={!!lead}>
            {(aspectRatio) => (
              // The page's first image is where a row's thumbnail lands as the Article opens (FEE-114).
              <LeadSlot active={!!lead}>
                <Image
                  testID="block-image"
                  source={{ uri: block.src }}
                  accessible={!!block.alt}
                  role={block.alt ? 'img' : undefined}
                  aria-label={block.alt}
                  contentFit="cover"
                  onDisplay={leadDisplayed}
                  className="w-full bg-surface"
                  // A style, since expo-image ignores rounding classes (FEED-235).
                  style={{ aspectRatio, borderRadius: PICTURE_CORNER }}
                />
              </LeadSlot>
            )}
          </ImageFrame>
          {block.caption ? (
            <AppText variant="label" className="text-text-muted">
              {block.caption}
            </AppText>
          ) : null}
        </View>
      );
    case 'code':
      return <CodeBlock lines={block.lines} />;
    case 'post':
      return (
        <PostBlock post={block}>
          {block.paragraphs.map((spans, i) => (
            <AppText key={i} variant="reading" className="text-text-muted">
              <Spans spans={spans} />
            </AppText>
          ))}
        </PostBlock>
      );
    case 'video':
      return <VideoBlock video={block} at={at} />;
    case 'omitted':
      return (
        <View className="gap-inside">
          <AppText variant="label" className="text-text-muted">
            {OMITTED[block.kind]}
          </AppText>
          {link ? <OpenOriginal link={link} /> : null}
        </View>
      );
  }
}

/**
 * An Article's blocks, drawn with the app's own components; never a WebView (T17, Q8). `link`
 * is offered beside anything left out; the way to the original at the end is the screen's.
 */
/** `lead`: the first block, an image, is the page's lead (FEE-114). */
export function ArticleBlocks({ blocks, link, lead }: { blocks: Block[]; link?: string; lead?: boolean }) {
  return (
    <PlayingVideoProvider>
      <View className="gap-group">
        {blocks.map((block, i) => (
          <BlockView key={i} block={block} link={link} lead={lead && i === 0} at={i} />
        ))}
      </View>
    </PlayingVideoProvider>
  );
}
