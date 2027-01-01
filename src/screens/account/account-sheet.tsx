import Constants from 'expo-constants';
import type { SymbolViewProps } from 'expo-symbols';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { useAuth } from '@/auth/auth-context';
import { ChoiceDialog, type Choice } from '@/components/choice-dialog';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { useSheet, useStartState } from '@/navigation/start-state';
import { AppSymbol } from '@/components/app-symbol';
import { AppText } from '@/components/app-text';
import { DepthPressable } from '@/components/depth-pressable';
import { NativeSheet } from '@/components/native-sheet';
import { TonalGroup } from '@/components/tonal-group';
import { buildLine } from '@/screens/account/build-line';
import { useEnvironment, useSizeScale } from '@/environment';
import { rippleColor } from '@/theme/depth';
import { spacing } from '@/theme/spacing';
import { useThemeChoice, type ThemeChoice } from '@/theme/theme-choice';
import { themes } from '@/theme/tokens';

const CIRCLE = 40;
const ICON = 24;
/** A row's least height: Material's list item, past a thumb's 48 dp (FEED-238). */
const ROW = 56;

/** Which build is installed (FEE-140), worked out once: it can't change while the app runs. */
const BUILD = buildLine({
  release: process.env.EXPO_PUBLIC_SENTRY_RELEASE,
  version: Constants.expoConfig?.version ?? '',
  dev: __DEV__,
});

/** The Themes to choose from (FEED-191, D71), the default first. */
const THEME_CHOICES: readonly Choice<ThemeChoice>[] = [
  { value: 'system', label: 'Follow device settings' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/**
 * One thing to do in the sheet: an icon and its words, the whole row tappable. A setting's row shows its `value`
 * under its name, so you can read it without opening anything (D16), and TalkBack hears both.
 */
function SheetRow({
  label,
  value,
  icon,
  onPress,
  busy = false,
  busyLabel,
  tone = 'plain',
}: {
  label: string;
  value?: string;
  icon: SymbolViewProps['name'];
  onPress: () => void;
  busy?: boolean;
  busyLabel?: string;
  /** `destructive` colours it brick: this action deletes something for good (D19). */
  tone?: 'plain' | 'destructive';
}) {
  const { colorScheme } = useEnvironment();
  const shown = busy && busyLabel ? busyLabel : label;
  const heard = value ? `${shown}, ${value}` : shown;
  const destructive = tone === 'destructive';
  const colour = destructive ? themes[colorScheme].destructive : themes[colorScheme].text;
  return (
    <Pressable
      role="button"
      aria-label={heard}
      aria-busy={busy}
      aria-disabled={busy}
      disabled={busy}
      onPress={onPress}
      android_ripple={{ color: rippleColor(colorScheme) }}
      className={busy ? 'flex-row items-center gap-group px-group py-related opacity-60' : 'flex-row items-center gap-group px-group py-related'}
      style={{ minHeight: ROW }}
    >
      {/* The icon grows with the text, as its words do, and never shrinks to make room (Q16). */}
      <AppSymbol
        name={icon}
        size={ICON}
        tintColor={colour}
        style={{ flexShrink: 0 }}
      />
      <View className="shrink">
        <AppText variant="action" className={destructive ? 'text-destructive' : 'text-text'} accessible={false}>
          {shown}
        </AppText>
        {value ? (
          <AppText variant="label" className="text-text-muted" accessible={false}>
            {value}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );
}

/**
 * The Account sheet (P17): who is signed in, the Theme (FEED-191), then, in a group of their own, Sign out and
 * Delete account last (Q32, FEED-238), and below them which build this is (FEE-140). Manage Feeds is gone (FEE-97).
 */
function AccountSheetContent({ onDelete, onTheme }: { onDelete: () => void; onTheme: () => void }) {
  const { account, signOut, signingOut, deletion } = useAuth();
  const { choice } = useThemeChoice();

  return (
    <View testID="account-sheet" className="gap-related pb-section">
      {account ? (
        // The Account's value, shown without opening anything (Q33).
        <View className="gap-inside px-edge pb-related">
          <AppText variant="title" className="text-text">
            {account.name ?? account.email}
          </AppText>
          {account.name ? (
            <AppText variant="label" className="text-text-muted">
              {account.email}
            </AppText>
          ) : null}
        </View>
      ) : null}
      {/* Settings in the first group (D17); Sign out and Delete account stay last, in their own (Q32). */}
      <View className="gap-related px-edge">
        <TonalGroup>
          <SheetRow
            label="Theme"
            value={THEME_CHOICES.find((theme) => theme.value === choice)?.label}
            icon={{ ios: 'circle.lefthalf.filled', android: 'contrast' }}
            onPress={onTheme}
          />
        </TonalGroup>
        <TonalGroup>
          <SheetRow
            label="Sign out"
            busyLabel="Signing out"
            busy={signingOut}
            icon={{ ios: 'rectangle.portrait.and.arrow.right', android: 'logout' }}
            onPress={() => void signOut()}
          />
          <SheetRow
            label="Delete account"
            busyLabel="Deleting account"
            busy={deletion === 'deleting'}
            tone="destructive"
            icon={{ ios: 'trash', android: 'delete' }}
            onPress={onDelete}
          />
        </TonalGroup>
      </View>
      {deletion === 'failed' ? (
        // Nothing was deleted and the User is still signed in: say so, and what to do (P18).
        <AppText variant="label" role="alert" className="px-edge text-text">
          Couldn&apos;t delete your account. Check your connection and try again.
        </AppText>
      ) : null}
      {/* Which build this is, last and quiet: plain text to read, nothing to press (FEE-140). */}
      <AppText variant="label" className="px-edge pt-related text-text-muted">
        {BUILD}
      </AppText>
    </View>
  );
}

/**
 * The account circle at the top right of Feeds (P17): the User's initial in D5's
 * "yours" Gold, on a flat tonal face like the chips' (FEED-237). Tapping it opens the Account sheet.
 */
export function AccountButton() {
  const { account, deleteAccount } = useAuth();
  const [open, setOpen] = useSheet('account');
  // Delete account asks once, in Android's own dialog, before deleting it for good (P18, Q32, FEE-49). The dialog
  // sits beside the sheet, never inside it: it's a window over both.
  const [askingDelete, setAskingDelete] = useState(false);
  // Choosing the Theme is Android's own dialog, beside the sheet like Delete's (FEED-191). It stays open over the
  // sheet, and closes once you choose.
  const [choosingTheme, setChoosingTheme] = useState(useStartState().dialog === 'theme');
  const { choice, choose } = useThemeChoice();
  const close = () => setOpen(false);
  // Grows with the initial inside it, so large text never outgrows the circle (Q16).
  const size = CIRCLE * useSizeScale();

  return (
    <>
      <DepthPressable
        level="tonal"
        role="button"
        aria-label={account ? `Account, ${account.name ?? account.email}` : 'Account'}
        onPress={() => setOpen(true)}
        // The target is past 48 dp with the hit slop (Q15).
        hitSlop={spacing.related}
        // Its Gold initial says "yours" (D5).
        className="items-center justify-center"
        style={{ width: size, height: size }}
      >
        {account ? (
          <AppText variant="label" className="text-accent" accessible={false}>
            {account.initial}
          </AppText>
        ) : null}
      </DepthPressable>
      <NativeSheet open={open} onClose={close}>
        <AccountSheetContent onDelete={() => setAskingDelete(true)} onTheme={() => setChoosingTheme(true)} />
      </NativeSheet>
      <ChoiceDialog
        open={choosingTheme}
        title="Theme"
        choices={THEME_CHOICES}
        selected={choice}
        onCancel={() => setChoosingTheme(false)}
        onChoose={(next) => {
          setChoosingTheme(false);
          choose(next);
        }}
      />
      <ConfirmDialog
        open={askingDelete}
        title="Delete your account and everything in it?"
        message="This can't be undone."
        confirmLabel="Delete"
        onCancel={() => setAskingDelete(false)}
        onConfirm={() => {
          setAskingDelete(false);
          void deleteAccount();
        }}
      />
    </>
  );
}
