import { useState, type ReactNode } from 'react';
import { ScrollView, ToastAndroid, useWindowDimensions, View } from 'react-native';

import { AppButton } from '@/components/app-button';
import { AppSymbol } from '@/components/app-symbol';
import { AppText } from '@/components/app-text';
import { NativeSheet } from '@/components/native-sheet';
import { NativeTextField } from '@/components/native-text-field';
import { DepthPressable } from '@/components/depth-pressable';
import { useEnvironment } from '@/environment';
import { useAddFeed, useNewAddress, type AddFeedReason, type AddressForm, type FeedChoice } from '@/feeds/feeds-data';
import { themes } from '@/theme/tokens';
import { typeScale } from '@/theme/type';

/** What went wrong, and what to do next. */
const ERRORS: Record<AddFeedReason, string> = {
  'invalid-url': 'Enter an address or a Handle, like theverge.com or @jane@mastodon.social.',
  unreachable: 'Couldn’t reach that address. Check it, or enter the site’s feed URL.',
  timeout: 'That address took too long to answer. Try again in a moment.',
  'too-large': 'That feed is too large for feedPad.',
  'not-a-feed': 'That address isn’t an RSS or Atom feed. Try the site’s feed URL.',
  'no-feed-found': 'No feed found at that address. Try the site’s feed URL.',
  // A fediverse handle its instance has no account for (FEED-181).
  'handle-not-found': 'No account found for that handle. Check the spelling.',
  // Past the User's allowance of adds (T60): nothing was fetched, so a short wait is all it takes.
  limited: 'Try again in a few minutes.',
};

/** One of a site's feeds, to choose (T21): its title, and the site it's on. */
function Choice({ choice, onChoose }: { choice: FeedChoice; onChoose: (url: string) => void }) {
  const host = new URL(choice.url).hostname.replace(/^www\./, '');
  return (
    // A choice you press: a soft card on the sheet, sinking as it's pressed (FEE-81, D27).
    <DepthPressable
      level="soft"
      shape="card"
      role="button"
      aria-label={`${choice.title}, ${host}`}
      onPress={() => onChoose(choice.url)}
      className="gap-inside px-group py-related"
    >
      <AppText variant="reading" className="text-text" accessible={false}>
        {choice.title}
      </AppText>
      <AppText variant="label" className="text-text-muted" accessible={false}>
        {host}
      </AppText>
    </DepthPressable>
  );
}

/** What Add a Feed can add (FEED-207), each with how to add it. */
const KINDS = [
  { icon: 'language', kind: 'A website or its feed', how: 'theverge.com, or the feed’s own address' },
  { icon: 'alternate_email', kind: 'A Mastodon or Bluesky account', how: '@jane@mastodon.social, or a profile address' },
  { icon: 'mail', kind: 'A newsletter', how: 'The feed address Kill the Newsletter gives you' },
] as const;

/** A kind's icon, centred on the first line of its name. */
const KIND_ICON = 20;
const KIND_ICON_NUDGE = (typeScale.action.lineHeight - KIND_ICON) / 2;

/**
 * What the idle Add a Feed sheet can add (FEED-207): under Add Feed, so the button stays put when the list steps aside.
 * TalkBack reads each kind and how to add it as one item, after the field; the icons are decoration.
 */
function AddableKinds() {
  const { colorScheme } = useEnvironment();
  return (
    <View className="gap-related pt-related">
      <AppText variant="label" className="text-text-muted">
        You can add
      </AppText>
      {KINDS.map(({ icon, kind, how }) => (
        <View key={kind} accessible aria-label={`${kind}, ${how.charAt(0).toLowerCase()}${how.slice(1)}`} className="flex-row gap-group">
          <AppSymbol
            name={{ ios: 'circle', android: icon }}
            size={KIND_ICON}
            tintColor={themes[colorScheme].textMuted}
            style={{ marginTop: KIND_ICON_NUDGE, flexShrink: 0 }}
            importantForAccessibility="no-hide-descendants"
          />
          {/* The words wrap beside the icon at the largest font, as the Account sheet's do (Q16). */}
          <View className="shrink">
            <AppText variant="action" className="text-text">
              {kind}
            </AppText>
            <AppText variant="label" className="text-text-muted">
              {how}
            </AppText>
          </View>
        </View>
      ))}
    </View>
  );
}

/** At most this much of the screen's height: a long list of feeds scrolls inside the sheet (Q16). */
const SHEET_MAX = 0.85;

/** What tells one address sheet from another: its words, and the form it sends to. */
type AddressSheetProps = {
  open: boolean;
  onClose: () => void;
  /** A Feed found or already followed: the sheet closes on its chip. */
  onFeed: (feedId: string) => void;
  form: AddressForm;
  heading: string;
  /** A line under the heading saying what happens. */
  hint?: string;
  placeholder?: string;
  /** Shown under the button while nothing is typed and no answer shows (FEED-207). */
  idle?: ReactNode;
  submit: { label: string; busyLabel: string };
  testID: string;
};

/**
 * A sheet that takes a website or feed URL (FEE-45, Q32): adding a Feed, or giving one a new address (FEE-129). What's
 * typed stays while the sheet is closed, for the next time it opens; a Feed found, or one already followed, closes it
 * on that Feed's chip (`onFeed`), a followed one with a quiet note naming it (T22).
 */
function AddressSheet({ open, onClose, onFeed, form, heading, hint, placeholder, idle, submit: labels, testID }: AddressSheetProps) {
  const { view, add } = form;
  const [typed, setTyped] = useState('');
  // The field keeps its own text natively; after a Feed is found it starts afresh, empty.
  const [adds, setAdds] = useState(0);
  const { height } = useWindowDimensions();
  const adding = view.status === 'busy';
  const error = view.status === 'error' ? ERRORS[view.reason] : null;

  const followed = (title: string, feedId: string) => {
    ToastAndroid.show(`You already follow ${title}.`, ToastAndroid.SHORT);
    onFeed(feedId);
  };
  const addFrom = async (address: string) => {
    if (!address.trim() || adding) return;
    const outcome = await add(address);
    if (outcome.kind === 'already') followed(outcome.title, outcome.feedId);
    else if (outcome.kind === 'added') {
      setTyped('');
      setAdds((count) => count + 1);
      // Even if the sheet was swiped shut meanwhile: the Feed was found, so its chip opens.
      onFeed(outcome.feedId);
    }
  };
  const submit = () => addFrom(typed);

  return (
    <NativeSheet open={open} onClose={onClose}>
      {/* Scrolls past most of the screen: a site can offer up to ten feeds, and the largest font needs room (Q16). */}
      <ScrollView testID={testID} style={{ maxHeight: height * SHEET_MAX }} keyboardShouldPersistTaps="handled">
        <View className="gap-group px-edge pb-section">
          <AppText variant="title" className="text-text">
            {heading}
          </AppText>
          {hint ? (
            <AppText variant="label" className="text-text-muted">
              {hint}
            </AppText>
          ) : null}
          {/* Material's filled field, its label floating inside it (FEE-81). */}
          <NativeTextField
            key={adds}
            label="Address or Handle"
            placeholder={placeholder}
            defaultValue={typed}
            onChangeText={setTyped}
            onSubmitEditing={() => void submit()}
            editable={!adding}
          />
          {error ? (
            <AppText variant="label" role="alert" className="text-text">
              {error}
            </AppText>
          ) : null}
          {view.status === 'choose' ? (
            <View className="gap-related">
              <AppText variant="label" className="text-text-muted">
                This site has more than one feed. Choose one.
              </AppText>
              {view.choices.map((choice) => (
                <Choice key={choice.url} choice={choice} onChoose={addFrom} />
              ))}
            </View>
          ) : null}
          <AppButton label={adding ? labels.busyLabel : labels.label} onPress={() => void submit()} busy={adding} disabled={!typed.trim()} />
          {view.status === 'idle' && !typed.trim() ? idle : null}
        </View>
      </ScrollView>
    </NativeSheet>
  );
}

type SheetProps = Pick<AddressSheetProps, 'open' | 'onClose' | 'onFeed'>;

/** Adding a Feed, in a sheet over Feeds (FEE-45), from an address or a Handle and nothing else (FEE-96, FEED-181). */
export function AddFeedSheet(props: SheetProps) {
  return (
    <AddressSheet
      {...props}
      form={useAddFeed()}
      heading="Add a Feed"
      placeholder="theverge.com"
      idle={<AddableKinds />}
      submit={{ label: 'Add Feed', busyLabel: 'Adding…' }}
      testID="add-feed-sheet"
    />
  );
}

/**
 * A not-updating Feed's new address (FEE-129), found as adding finds one; the Feed keeps its name and Articles. It
 * starts empty and suggests nothing, so nothing in it reads as the old address (Q9).
 */
export function NewAddressSheet({ feed, ...props }: SheetProps & { feed: { id: string; title: string } }) {
  return (
    <AddressSheet
      {...props}
      form={useNewAddress(feed.id)}
      heading={`New address for ${feed.title}`}
      hint="Its name and Articles stay."
      submit={{ label: 'Use this address', busyLabel: 'Checking…' }}
      testID="new-address-sheet"
    />
  );
}
