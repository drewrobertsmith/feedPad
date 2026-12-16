import { createContext, use, useEffect, useState, type ReactNode } from 'react';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';

import { useEnvironment } from '@/environment';
import { motion } from '@/theme/motion';

const { duration, fadeIn } = motion.rowsArrive;

const ArrivalContext = createContext<readonly string[]>([]);

/** Gives the rows the Articles that just arrived in view, at the top (from `useNewArticles`). */
export function ArrivalProvider({ arrived, children }: { arrived: readonly string[]; children: ReactNode }) {
  return <ArrivalContext value={arrived}>{children}</ArrivalContext>;
}

/**
 * One row of Feeds. A row that arrives in view fades in once the rows below have made room, so it never shows
 * over them while they move; decided as it mounts, so a later arrival never restarts it.
 */
export function ArrivingRow({ id, children }: { id: string; children: ReactNode }) {
  const arrived = use(ArrivalContext);
  const { reduceMotion } = useEnvironment();
  const [arriving] = useState(() => !reduceMotion && arrived.includes(id));
  const opacity = useSharedValue(arriving ? 0 : 1);
  useEffect(() => {
    if (arriving) opacity.set(withDelay(duration, withTiming(1, { duration: fadeIn })));
  }, [arriving, opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return <Animated.View style={style}>{children}</Animated.View>;
}
