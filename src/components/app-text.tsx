import { Text, type TextProps } from 'react-native';

import { useEnvironment } from '@/environment';
import { typeScale, type TypeVariant } from '@/theme/type';

type AppTextProps = Omit<TextProps, 'style'> & {
  variant: TypeVariant;
  /** Uniwind classes for colour; size and family come from the variant. */
  className?: string;
  /** How much of its size it's drawn at, for a title that shrinks to its room (`FittedTitle`); its line keeps its height. */
  fit?: number;
};

/** The variants TalkBack announces as headings (Q15). */
const HEADINGS = new Set<TypeVariant>(['display', 'title', 'headline', 'subhead']);

/** All text in feedPad. Android's font size setting applies on top (allowFontScaling stays on). */
export function AppText({ variant, className = 'text-text', fit = 1, ...props }: AppTextProps) {
  const { fontScale } = useEnvironment();
  const { fontSize, lineHeight, ...face } = typeScale[variant];

  return (
    <Text
      role={HEADINGS.has(variant) ? 'heading' : undefined}
      className={className}
      style={{ ...face, fontSize: fontSize * fontScale * fit, lineHeight: lineHeight * fontScale }}
      {...props}
    />
  );
}
