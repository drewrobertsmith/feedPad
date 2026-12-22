import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { LogBox, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/app-text';
import { AuthContext } from '@/auth/auth-context';
import { EnvironmentProvider } from '@/environment';
import { GALLERY, type GalleryEntry } from '@/screens/gallery/registry';
import { spacing } from '@/theme/spacing';
import { memoryThemeChoiceStore, ThemeChoiceProvider } from '@/theme/theme-choice';
import type { ThemeName } from '@/theme/tokens';
import { FeedsContext } from '@/feeds/feeds-data';
import { StartContext } from '@/navigation/start-state';
import { createWorld, worldAuth, worldEnvironment, worldFeeds, type CatalogWorld } from '@/worlds/world';

const ALL = GALLERY.flatMap((entry) => entry.worlds.map((world) => ({ entry, world })));

function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      role="radio"
      aria-label={label}
      aria-checked={selected}
      onPress={onPress}
      className={selected ? 'rounded-full bg-indicator px-related py-inside' : 'rounded-full px-related py-inside'}
    >
      <AppText variant="label" className={selected ? 'text-accent' : 'text-text-muted'}>
        {label}
      </AppText>
    </Pressable>
  );
}

/** A single-choice group of `Choice`s. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View role="radiogroup" aria-label={label} className="flex-row flex-wrap gap-related">
      {children}
    </View>
  );
}

/** A world that starts with nothing open, at the top. */
const NOWHERE = {};

/** How long after a world opens its new Articles arrive (FEE-102). */
const ARRIVAL_DELAY = 300;

/**
 * Applies the world while the gallery is in front, and hands the theme back to the phone whenever it isn't: the
 * world's theme is set natively, for the whole app, so a screen opened over the gallery would keep it (FEED-186).
 */
function WorldPreview({ entry, world, theme }: { entry: GalleryEntry; world: CatalogWorld; theme: ThemeName }) {
  const spec = { ...world.spec, colorScheme: theme };
  // `world` comes from the catalog, so it's stable while it stays selected.
  useFocusEffect(useCallback(() => createWorld({ ...world.spec, colorScheme: theme }).dispose, [world, theme]));
  // One world's Feeds for as long as it's shown: removing a Feed changes it, and it keeps the change (FEE-97).
  const [feeds] = useState(() => worldFeeds(spec));
  // The world's own Theme choice, so choosing one here never reaches the phone's (FEED-191).
  const [themeChoice] = useState(() => memoryThemeChoiceStore(world.spec.theme ?? null));
  // A world whose new Articles arrive does so just after it opens (FEE-102).
  useEffect(() => {
    if (world.spec.arrivals === undefined) return;
    const timer = setTimeout(() => feeds.arrive(), ARRIVAL_DELAY);
    return () => clearTimeout(timer);
  }, [world, feeds]);
  return (
    <AuthContext value={worldAuth(spec)}>
      <FeedsContext value={feeds}>
        <EnvironmentProvider environment={worldEnvironment(spec)}>
          <ThemeChoiceProvider store={themeChoice}>
            {/* Where the world starts, as its Feeds are provided: screens take no props for it (FEE-105). */}
            <StartContext value={entry.start?.(spec) ?? NOWHERE}>{entry.render(spec)}</StartContext>
          </ThemeChoiceProvider>
        </EnvironmentProvider>
      </FeedsContext>
    </AuthContext>
  );
}

/** A world alone, filling the screen, to be looked at or captured (FEE-70): no dev warnings drawn over it. */
function Capture({ children }: { children: ReactNode }) {
  useEffect(() => {
    LogBox.ignoreAllLogs(true);
    return () => LogBox.ignoreAllLogs(false);
  }, []);
  return <View className="flex-1 bg-background">{children}</View>;
}

/** Dev-only (T13): the real screens, once per world, to walk a ticket's state table. */
export function GalleryScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // The link is the single source of truth, so `feedpad://gallery?world=…&theme=…`
  // switches an open gallery too. `capture=1` shows the world alone, filling the screen (FEE-70).
  const params = useLocalSearchParams<{ world?: string; theme?: string; capture?: string }>();
  const selected = ALL.find(({ world }) => world.id === params.world) ?? ALL[0];
  // Link parameters are untrusted (Q25): anything but a known theme means the world's own.
  const theme = params.theme === 'dark' || params.theme === 'light' ? params.theme : selected.world.spec.colorScheme;

  if (params.capture === '1') {
    return (
      <Capture>
        <WorldPreview key={`${selected.world.id}-${theme}`} entry={selected.entry} world={selected.world} theme={theme} />
      </Capture>
    );
  }

  return (
    <ScrollView className="flex-1 bg-background">
      <View className="gap-group px-edge pb-section" style={{ paddingTop: insets.top + spacing.group }}>
        <AppText variant="title">State gallery</AppText>
        <Row label="Theme">
          {(['dark', 'light'] as const).map((name) => (
            <Choice
              key={name}
              label={name === 'dark' ? 'Dark' : 'Light'}
              selected={theme === name}
              onPress={() => router.setParams({ theme: name })}
            />
          ))}
        </Row>
        {GALLERY.map((entry) => (
          <View key={entry.screen} className="gap-related">
            <AppText variant="label" className="text-text-muted">
              {entry.screen}
            </AppText>
            <Row label={`${entry.screen} worlds`}>
              {entry.worlds.map((world) => (
                <Choice
                  key={world.id}
                  label={world.label}
                  selected={selected.world.id === world.id}
                  onPress={() => router.setParams({ world: world.id, theme: undefined })}
                />
              ))}
            </Row>
          </View>
        ))}
      </View>
      <View className="h-[640px] border-t border-decor">
        {/* Keyed, so choosing another world or theme starts it fresh. */}
        <WorldPreview key={`${selected.world.id}-${theme}`} entry={selected.entry} world={selected.world} theme={theme} />
      </View>
    </ScrollView>
  );
}
