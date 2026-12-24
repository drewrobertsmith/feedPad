import { View } from 'react-native';

import { AppText } from '@/components/app-text';
import { DepthPressable } from '@/components/depth-pressable';
import { useEnvironment } from '@/environment';
import { BUTTON_CORNER } from '@/theme/depth';
import { motion } from '@/theme/motion';

/** A button's least height; larger text makes it taller (Q16). */
const HEIGHT = 40;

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
  const primary = tone === 'primary';
  const colour = tone === 'destructive' ? 'text-destructive' : primary && !disabled ? 'text-on-action' : 'text-text';
  return (
    <DepthPressable
      level={!primary ? 'tonal' : disabled ? 'soft' : 'action'}
      corner={primary ? BUTTON_CORNER.primary : BUTTON_CORNER.plain}
      pressedCorner={primary ? BUTTON_CORNER.primaryPressed : undefined}
      settle={primary && !reduceMotion ? motion.chipSelect : undefined}
      role="button"
      aria-label={busy && busyLabel ? busyLabel : accessibleName}
      aria-disabled={off}
      aria-busy={busy}
      disabled={off}
      onPress={onPress}
      frameClassName={primary ? 'self-stretch' : 'self-start'}
      className={`justify-center px-group ${primary ? 'items-center py-group' : 'py-related'} ${off ? 'opacity-60' : ''}`}
      style={{ minHeight: HEIGHT }}
    >
      {busyLabel ? (
        // Both labels lie in one cell, centred; only the one that applies shows, and only it is heard.
        <View>
          <AppText variant="label" aria-hidden={!busy} className={`text-center ${colour} ${busy ? '' : 'opacity-0'}`}>
            {busyLabel}
          </AppText>
          <AppText variant="label" aria-hidden={busy} className={`absolute inset-x-0 text-center ${colour} ${busy ? 'opacity-0' : ''}`}>
            {label}
          </AppText>
        </View>
      ) : (
        <AppText variant="label" className={colour}>
          {label}
        </AppText>
      )}
    </DepthPressable>
  );
}
