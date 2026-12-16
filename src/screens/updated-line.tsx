import { useEffect, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  LayoutAnimationConfig,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { AppText } from '@/components/app-text';
import { useEnvironment, useMinuteClock } from '@/environment';
import { useLastUpdated } from '@/feeds/feeds-data';
import { updatedLine, type UpdatedLine as Parts } from '@/feeds/use-pull';
import { motion } from '@/theme/motion';
import { spacing } from '@/theme/spacing';
import { themes } from '@/theme/tokens';

const OUT = FadeOut.duration(motion.lineChange.out);
const IN = FadeIn.delay(motion.lineChange.out).duration(motion.lineChange.in);

/**
 * The line under the Feeds title (D20, FEE-104), drawn in its parts so only what changes moves: when a
 * part's words change, the old words fade out fully, then the new ones fade in, in the same moment as the
 * rows. "Updated" stays put while the time changes. When the screen opens, the line is simply there. TalkBack
 * hears it as one line. With Remove animations on, the text just changes (Q17). `live` puts the pulsing dot
 * before the words, while New Articles stream in (FEED-221).
 */
export function UpdatedLine({ still, time, live = false }: Parts & { live?: boolean }) {
  const { reduceMotion } = useEnvironment();
  const entering = reduceMotion ? undefined : IN;
  const exiting = reduceMotion ? undefined : OUT;
  return (
    <View testID="updated-line" accessible accessibilityRole="text" aria-label={still + time} className="flex-row">
      {/* The line's first words appear with the screen; only a later change of words moves (seen frame by frame). */}
      <LayoutAnimationConfig skipEntering>
      <LiveDot live={live} />
      <Animated.View key={still} entering={entering} exiting={exiting}>
        <AppText variant="label" className="text-text-muted">
          {still}
        </AppText>
      </Animated.View>
      {time ? (
        <Animated.View key={time} entering={entering} exiting={exiting}>
          <AppText variant="label" className="text-text-muted">
            {time}
          </AppText>
        </Animated.View>
      ) : null}
      </LayoutAnimationConfig>
    </View>
  );
}

/**
 * The line under the Feeds title (FEE-47): how fresh All is, so you know whether pulling down is worth it.
 * Information, not a count (P7). Nothing until there's something to say: it draws no view then, so the top
 * bar has no gap under its title. "Updating…" lasts until a pull's results are on screen (FEE-103). It reads
 * the minute clock itself, so a minute passing renders only this line, not the Feeds screen (FEE-106). Offline,
 * it says so in place of the pull (FEE-32). While New Articles stream in (FEED-219), it says "Updating…" with a
 * pulsing dot, and "Updated just now" once the last is on screen (FEED-221).
 */
export function FeedsUpdatedLine({ refreshing, offline, streaming = false }: { refreshing: boolean; offline: boolean; streaming?: boolean }) {
  const lastUpdated = useLastUpdated();
  const now = useMinuteClock();
  // Going offline is said once, out loud, for TalkBack (FEE-32); the line itself isn't read on every change.
  useEffect(() => {
    if (offline) AccessibilityInfo.announceForAccessibility('Offline');
  }, [offline]);
  const parts = updatedLine(refreshing || streaming, lastUpdated.status === 'ready' ? lastUpdated.at : null, now, offline);
  return parts ? <UpdatedLine {...parts} live={streaming && !offline} /> : null;
}

/** The dot is one grid step across, and sits the grid's step inside one element from the words (D9). */
const DOT = spacing.related;
const SLOT = DOT + spacing.inside;
const EMPHASIZED = Easing.bezier(0.2, 0, 0, 1);

/**
 * The pulsing dot before "Updating…" (FEED-221, owner's look), there only while a stream runs and while it leaves.
 */
function LiveDot({ live }: { live: boolean }) {
  const [shown, setShown] = useState(live);
  if (live && !shown) setShown(true);
  return shown ? <Dot live={live} onGone={() => setShown(false)} /> : null;
}

/**
 * The dot moves with the line's words (FEE-104): whatever is leaving fades first (`lineChange.out`), then its slot
 * opens or closes as the new words come in (`lineChange.in`), the dot growing from its left edge so it's always whole
 * and never over a word. Once in, it breathes (`motion.liveDot`). Purely visual: TalkBack hears the words. Remove
 * animations runs no stream, so it never shows then.
 */
function Dot({ live, onGone }: { live: boolean; onGone: () => void }) {
  const { colorScheme } = useEnvironment();
  const open = useSharedValue(0);
  const on = useSharedValue(0);
  const pulse = useSharedValue(1);
  useEffect(() => {
    const { out, in: comeIn } = motion.lineChange;
    const ease = (duration: number) => ({ duration, easing: EMPHASIZED });
    if (live) {
      open.set(withDelay(out, withTiming(1, ease(comeIn))));
      on.set(withDelay(out, withTiming(1, ease(comeIn))));
      const breathe = withTiming(motion.liveDot.dim, { duration: motion.liveDot.pulse, easing: Easing.inOut(Easing.ease) });
      pulse.set(withDelay(out + comeIn, withRepeat(breathe, -1, true)));
      return;
    }
    on.set(withTiming(0, ease(out)));
    open.set(
      withDelay(
        out,
        withTiming(0, ease(comeIn), (done) => {
          if (done) scheduleOnRN(onGone);
        }),
      ),
    );
  }, [live, open, on, pulse, onGone]);
  const slot = useAnimatedStyle(() => ({ width: open.get() * SLOT }));
  const dot = useAnimatedStyle(() => ({ opacity: on.get() * pulse.get(), transform: [{ scale: on.get() }] }));
  return (
    <Animated.View testID="live-dot" importantForAccessibility="no-hide-descendants" aria-hidden className="justify-center" style={slot}>
      <Animated.View
        style={[{ width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: themes[colorScheme].accent, transformOrigin: 'left center' }, dot]}
      />
    </Animated.View>
  );
}
