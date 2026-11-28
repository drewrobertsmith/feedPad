import { ScrollView, Text, View } from 'react-native';

import { useEnvironment } from '@/environment';
import type { CodeToken } from '@/feeds/feeds-data';
import { spacing } from '@/theme/spacing';
import { codeThemes, transparent } from '@/theme/tokens';
import { typeScale } from '@/theme/type';

/** How wide the fade is where a long line runs past the block's edge. */
const FADE = spacing.group * 2;

/**
 * Code in an Article (FEE-149), on a surface set into the page: JetBrains Mono, its lines and indentation exactly as
 * written, each token coloured by the role its source gave it from feedSmith's code palette (Q30). Long lines scroll
 * sideways inside the block, never wrap; a fade at the right edge says there's more, and the end of the longest line
 * scrolls clear of it. TalkBack reads it as code, in one piece.
 */
export function CodeBlock({ lines }: { lines: CodeToken[][] }) {
  const { colorScheme, fontScale } = useEnvironment();
  const colours = codeThemes[colorScheme];
  const { fontSize, lineHeight, ...face } = typeScale.code;
  const plain = lines.map((line) => line.map((token) => token.text).join('')).join('\n');
  return (
    <View testID="block-code" className="overflow-hidden rounded-lg" style={{ backgroundColor: colours.surface }}>
      <ScrollView
        testID="code-scroll"
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ padding: spacing.group, paddingRight: FADE }}
      >
        <Text
          accessibilityLabel={`Code: ${plain}`}
          style={{ ...face, fontSize: fontSize * fontScale, lineHeight: lineHeight * fontScale, color: colours.text }}
        >
          {lines.map((line, i) => (
            <Text key={i}>
              {line.map((token, j) => (
                <Text
                  key={j}
                  style={token.role ? { color: colours[token.role], fontStyle: token.role === 'comment' ? 'italic' : undefined } : undefined}
                >
                  {token.text}
                </Text>
              ))}
              {i < lines.length - 1 ? '\n' : null}
            </Text>
          ))}
        </Text>
      </ScrollView>
      <View
        testID="code-fade"
        pointerEvents="none"
        className="absolute bottom-0 right-0 top-0"
        style={{ width: FADE, backgroundImage: `linear-gradient(to right, ${transparent(colours.surface)}, ${colours.surface})` }}
      />
    </View>
  );
}
