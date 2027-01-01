import { useEffect, useState, type ReactNode } from 'react';
import { View, type DimensionValue } from 'react-native';

import { useEnvironment, useSizeScale } from '@/environment';
import { depth, GROUP_CORNER, PICTURE_CORNER } from '@/theme/depth';
import { spacing } from '@/theme/spacing';
import { typeScale, type TypeVariant } from '@/theme/type';

/** How long a wait lasts before it shows: a quicker one would only flash. */
const SHOWN_AFTER_MS = 500;

type Waiting = { /** Whether the content is on its way; nothing shows otherwise. */ waiting: boolean };

/** What a wait looks like once it has lasted a moment (D85): still grey shapes where the content will be. */
function AfterAMoment({ children }: { children: ReactNode }) {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const later = setTimeout(() => setWaited(true), SHOWN_AFTER_MS);
    return () => clearTimeout(later);
  }, []);
  return waited ? children : null;
}

function Shape({ width, height, corner }: { width: DimensionValue; height: number; corner: number }) {
  const { colorScheme } = useEnvironment();
  return <View style={{ width, height, borderRadius: corner, backgroundColor: depth[colorScheme].tonal.face }} />;
}

/** One line of text to come: a bar about as tall as its letters, in the line's full height. */
function Line({ type, width }: { type: TypeVariant; width: DimensionValue }) {
  const scale = useSizeScale();
  const { fontSize, lineHeight } = typeScale[type];
  return (
    <View className="justify-center" style={{ height: lineHeight * scale }}>
      <Shape width={width} height={fontSize * 0.8 * scale} corner={GROUP_CORNER.inner} />
    </View>
  );
}

/** A chip's least height, as the real ones'; larger text makes it taller (Q16). */
const CHIP = 40;
const CHIPS = [52, 124, 108, 120];

/** The chip row to come, under room for the "Updated" line that arrives with it. TalkBack hears the rows' wait only. */
export function ChipRowSkeleton({ waiting }: Waiting) {
  const scale = useSizeScale();
  if (!waiting) return null;
  const height = Math.max(CHIP, typeScale.chip.lineHeight * scale + 2 * spacing.related);
  const updatedLine = typeScale.label.lineHeight * scale + spacing.inside;
  return (
    <AfterAMoment>
      <View
        className="flex-row gap-related overflow-hidden px-edge"
        style={{ paddingTop: updatedLine + spacing.related, paddingBottom: spacing.related }}
      >
        {CHIPS.map((width) => (
          <Shape key={width} width={width * scale} height={height} corner={height / 2} />
        ))}
      </View>
    </AfterAMoment>
  );
}

const PICTURE = 96;

function RowSkeleton({ picture = false }: { picture?: boolean }) {
  return (
    <View className="gap-inside px-edge py-group">
      <Line type="label" width="36%" />
      <View className="flex-row gap-group">
        <View className="flex-1">
          <Line type="reading" width="100%" />
          <Line type="reading" width="64%" />
          <Line type="label" width="40%" />
        </View>
        {picture ? <Shape width={PICTURE} height={PICTURE} corner={PICTURE_CORNER} /> : null}
      </View>
    </View>
  );
}

/** A screenful of Article rows to come. */
export function ArticleRowsSkeleton({ waiting }: Waiting) {
  if (!waiting) return null;
  return (
    <AfterAMoment>
      <View accessible role="progressbar" aria-label="Loading Articles">
        <RowSkeleton picture />
        <RowSkeleton />
        <RowSkeleton picture />
        <RowSkeleton />
      </View>
    </AfterAMoment>
  );
}

const TEXT = ['100%', '94%', '98%', '90%', '97%', '48%'] as const;

/** An Article to come: its headline too, unless the row it was opened from gave one (`titled`). */
export function ArticleSkeleton({ waiting, titled }: Waiting & { titled: boolean }) {
  if (!waiting) return null;
  return (
    <AfterAMoment>
      <View accessible role="progressbar" aria-label="Loading the Article" className="gap-section">
        <View className="gap-related">
          {titled ? null : (
            <View>
              <Line type="headline" width="100%" />
              <Line type="headline" width="70%" />
            </View>
          )}
          <Line type="label" width="45%" />
        </View>
        <View>
          {TEXT.map((width) => (
            <Line key={width} type="reading" width={width} />
          ))}
        </View>
      </View>
    </AfterAMoment>
  );
}
