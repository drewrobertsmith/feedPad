import { View } from 'react-native';

import { AppText } from '@/components/app-text';
import { DepthPressable } from '@/components/depth-pressable';
import { useEnvironment } from '@/environment';
import { BUTTON_CORNER } from '@/theme/depth';
import { motion } from '@/theme/motion';
import { spacing } from '@/theme/spacing';

/** A button's least height; larger text makes it taller (Q16). */
const HEIGHT = 40;

const TONAL = { level: 'tonal', corner: BUTTON_CORNER.plain, frame: 'self-start', box: 'py-related', type: 'label' } as const;
const PRIMARY = {
  level: 'action',
  corner: BUTTON_CORNER.primary,
  pressedCorner: BUTTON_CORNER.primaryPressed,
  // Its face eases from quiet to Forest once it's ready.
  settle: motion.chipSelect,
  frame: 'self-stretch',
  box: 'items-center py-group',
  colour: 'text-on-action',
  type: 'action',
} as const;
const LOOKS = {
  plain: { ...TONAL, colour: 'text-text' },
  destructive: { ...TONAL, colour: 'text-destructive' },
  primary: PRIMARY,
  /** The main button before it can be used: quiet, so it doesn't ask to be tapped. */
  primaryWaiting: { ...PRIMARY, level: 'soft', colour: 'text-text' },
} as const;

/**
 * The shared button (FEED-236): flat and tonal, or Forest and full width for the one main thing to do. Never Gold, which
 * marks only what's chosen or yours (D5). Its label identifies it, at 4.5:1 on its face (Q14, D26).
 */
export function AppButton({
  label,
  accessibleName = label,
  onPress,
  disabled = false,
  busy = false,
  busyLabel,
  tone = 'plain',
}: {
  label: string;
  /**
   * `primary` is the main thing to do, one to a surface; not ready (`disabled`), it's quiet. `destructive` colours the
   * label brick: it removes something for good (Q30, D19).
   */
  tone?: 'plain' | 'destructive' | 'primary';
  /** What TalkBack hears, when the label alone is too short out of context (Q15). Starts with the label. */
  accessibleName?: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  /**
   * What it says while busy (FEE-128), the longer of the two. The button keeps room for it, so its width, and
   * whatever sits beside it, never moves.
   */
  busyLabel?: string;
}) {
  const off = disabled || busy;
  const { reduceMotion } = useEnvironment();
  const { colour, type, frame, box, settle, ...face } = { settle: undefined, ...LOOKS[tone === 'primary' && disabled ? 'primaryWaiting' : tone] };
  return (
    <DepthPressable
      {...face}
      settle={reduceMotion ? undefined : settle}
      role="button"
      aria-label={busy && busyLabel ? busyLabel : accessibleName}
      aria-disabled={off}
      aria-busy={busy}
      disabled={off}
      onPress={onPress}
      // Drawn 40 tall, touched at 48 (FEED-240).
      hitSlop={spacing.inside}
      frameClassName={frame}
      className={`justify-center px-group ${box} ${off ? 'opacity-60' : ''}`}
      style={{ minHeight: HEIGHT }}
    >
      {busyLabel ? (
        // Both labels lie in one cell, centred; only the one that applies shows, and only it is heard.
        <View>
          <AppText variant={type} aria-hidden={!busy} className={`text-center ${colour} ${busy ? '' : 'opacity-0'}`}>
            {busyLabel}
          </AppText>
          <AppText variant={type} aria-hidden={busy} className={`absolute inset-x-0 text-center ${colour} ${busy ? 'opacity-0' : ''}`}>
            {label}
          </AppText>
        </View>
      ) : (
        <AppText variant={type} className={colour}>
          {label}
        </AppText>
      )}
    </DepthPressable>
  );
}
