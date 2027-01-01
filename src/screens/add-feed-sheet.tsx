import { Host } from '@expo/ui';
import { Checkbox } from '@expo/ui/jetpack-compose';
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, ToastAndroid, useWindowDimensions, View } from 'react-native';

import { AppButton } from '@/components/app-button';
import { AppSymbol } from '@/components/app-symbol';
import { AppText } from '@/components/app-text';
import { NativeMenu } from '@/components/native-menu';
import { NativeSheet } from '@/components/native-sheet';
import { NativeTextField } from '@/components/native-text-field';
import { TonalGroup } from '@/components/tonal-group';
import { DepthPressable } from '@/components/depth-pressable';
import { FeedIcon } from '@/components/feed-icon';
import { useEnvironment, useSizeScale } from '@/environment';
import { useAddFeed, useNewAddress, type AddFeedReason, type AddressForm, type FeedChoice, type FeedPreview, type LinkGroup, type PreviewArticle, type SiteFeeds } from '@/feeds/feeds-data';
import { useStartState } from '@/navigation/start-state';
import { publishedAgo } from '@/feeds/format';
import { spacing } from '@/theme/spacing';
import { themes } from '@/theme/tokens';
import { typeScale } from '@/theme/type';

/** What went wrong, and what to do next. */
const ERRORS: Record<AddFeedReason, string> = {
  'invalid-url': 'Enter an address or a Handle, like theverge.com or @jane@mastodon.social.',
  unreachable: 'Couldn’t reach that address. Check it, or enter the site’s feed address.',
  timeout: 'That address took too long to answer. Try again in a moment.',
  'too-large': 'That feed is too large for feedPad.',
  'not-a-feed': 'That address isn’t an RSS, Atom or JSON feed. Try the site’s feed address.',
  'no-feed-found': 'No feed found at that address. Try the site’s feed address.',
  // A fediverse handle its instance has no account for (FEED-181).
  'handle-not-found': 'No account found for that handle. Check the spelling.',
  // Past the User's allowance of adds (T60): nothing was fetched, so a short wait is all it takes.
  limited: 'Too many tries. Wait a few minutes.',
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

/**
 * A page with no feed's groups of links (FEED-228), to tick which to follow: each whole row is Material's checkbox, Gold
 * when ticked, since the groups chosen are yours (D5, Q30). A row says its name, then how many links and the first few's
 * words; TalkBack hears it as one checkbox. Preview waits until one is ticked.
 */
function LinkChoices({ groups, state, onPreview }: { groups: LinkGroup[]; state: SheetState; onPreview: (links: string[]) => void }) {
  const [chosen, setChosen] = useState<string[]>([]);
  const theme = themes[useEnvironment().colorScheme];
  const firstLine = typeScale.action.lineHeight * useSizeScale();
  const ticked = new Set(chosen);
  const toggle = (shape: string) => setChosen(ticked.has(shape) ? chosen.filter((other) => other !== shape) : [...chosen, shape]);
  return (
    <View className="gap-related">
      <AppText variant="label" className="text-text-muted">
        This page has no feed. Choose which of its links to follow.
      </AppText>
      <TonalGroup>
        {groups.map((group) => {
          const on = ticked.has(group.shape);
          return (
            <Pressable
              key={group.shape}
              role="checkbox"
              aria-checked={on}
              aria-label={`${group.name}, ${group.count} links: ${group.samples.join(', ')}`}
              onPress={() => toggle(group.shape)}
              android_ripple={{ color: theme.background }}
              className="flex-row gap-related px-group py-related"
            >
              {/* The row takes the touch, so the box itself has none (Material's pattern, as ChoiceDialog's radios). */}
              <View className="justify-center" style={{ height: firstLine }}>
                <Host matchContents pointerEvents="none" importantForAccessibility="no-hide-descendants">
                  <Checkbox value={on} colors={{ checkedColor: theme.accent, uncheckedColor: theme.textMuted, checkmarkColor: theme.background }} />
                </Host>
              </View>
              <View className="shrink" accessible={false}>
                <AppText variant="action" className="text-text">
                  {group.name}
                </AppText>
                <AppText variant="label" numberOfLines={2} className="text-text-muted">
                  {[`${group.count} links`, ...group.samples].join(' · ')}
                </AppText>
              </View>
            </Pressable>
          );
        })}
      </TonalGroup>
      <View className="pt-related">
        <SheetButton labels={PREVIEW_LABELS} state={state} disabled={chosen.length === 0} onPress={() => onPreview(chosen)} />
      </View>
    </View>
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
      <TonalGroup>
        {KINDS.map(({ icon, kind, how }) => (
          <View key={kind} accessible aria-label={`${kind}, ${how.charAt(0).toLowerCase()}${how.slice(1)}`} className="flex-row gap-group px-group py-related">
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
      </TonalGroup>
    </View>
  );
}

/** A preview's Feed icon (FEED-208): a step up from a row's favicon, beside the name and site. */
const PREVIEW_ICON = 32;

/** Where a Feed lives, as a host: its site's, or else its feed's. */
const hostOf = ({ siteUrl, feedUrl }: FeedPreview) => new URL(siteUrl ?? feedUrl).hostname.replace(/^www\./, '');

/**
 * One of a previewed Feed's newest Articles (FEED-208): when it was published, then its title in Literata, or an
 * untitled Article's first words in the author's small voice, as All's rows (Q29, T75). For checking, not reading:
 * nothing to press. TalkBack hears the words, then when.
 */
function PreviewRow({ article, now }: { article: PreviewArticle; now: number }) {
  const words = article.title ?? article.text ?? '';
  const ago = article.publishedAt === undefined ? undefined : publishedAgo(article.publishedAt, now);
  return (
    <View accessible aria-label={ago ? `${words}, ${ago}` : words} className="gap-inside px-group py-related">
      {ago ? (
        <AppText variant="label" className="text-text-muted">
          {ago}
        </AppText>
      ) : null}
      <AppText variant={article.title === undefined ? 'summary' : 'reading'} numberOfLines={3} className="text-text">
        {words}
      </AppText>
    </View>
  );
}

/** The ▾ after a site's feed's name, which opens its menu (FEED-210): Material's drop-down arrow. */
const MENU_ARROW = 24;

/** A previewed Feed's icon, name and line under it: where it lives, and for one of a site's feeds, which of them. */
function PreviewFace({ preview, line, arrow }: { preview: FeedPreview; line: string; arrow?: boolean }) {
  const { colorScheme } = useEnvironment();
  return (
    <>
      {/* No icon at all for a Feed without one: a bare initial reads as noise here (owner's call). */}
      {preview.iconUrl ? <FeedIcon key={preview.iconUrl} url={preview.iconUrl} title={preview.title} size={PREVIEW_ICON} /> : null}
      <View className="shrink">
        <View className="flex-row items-center gap-inside">
          <AppText variant="action" className="shrink text-text" accessible={false}>
            {preview.title}
          </AppText>
          {arrow ? (
            <AppSymbol
              name={{ ios: 'chevron.down', android: 'arrow_drop_down' }}
              size={MENU_ARROW}
              tintColor={themes[colorScheme].text}
              style={{ flexShrink: 0 }}
              importantForAccessibility="no-hide-descendants"
            />
          ) : null}
        </View>
        <AppText variant="label" className="text-text-muted" accessible={false}>
          {line}
        </AppText>
      </View>
    </>
  );
}

/**
 * One of a site's several feeds, previewed (FEED-210): its name says which of them it is and opens Android's menu of
 * them all, the current one checked, a tone lighter than the sheet. Picking another previews it in place; the one shown
 * looks nothing up. TalkBack hears the name, the site and which of how many, and what pressing does.
 */
function SiteFeedHeader({ preview, site, onPick }: { preview: FeedPreview; site: SiteFeeds; onPick: (url: string) => void }) {
  const [open, setOpen] = useState(useStartState().siteMenu === true);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const at = site.choices.findIndex((choice) => choice.url === site.chosen) + 1;
  const line = `${hostOf(preview)} · ${at} of ${site.choices.length} feeds on this site`;
  const { colorScheme } = useEnvironment();
  return (
    <View onLayout={(event) => setBox({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}>
      <Pressable
        role="button"
        aria-label={`${preview.title}, ${hostOf(preview)}, ${at} of ${site.choices.length} feeds on this site`}
        accessibilityHint="Shows the site’s other feeds"
        onPress={() => setOpen(true)}
        android_ripple={{ color: themes[colorScheme].background }}
        hitSlop={spacing.inside}
        className="flex-row items-center gap-related"
      >
        <PreviewFace preview={preview} line={line} arrow />
      </Pressable>
      {/* The menu anchors to an empty box laid over the name, as a chip's does (FEE-97); the box never takes a touch. */}
      <View className="absolute left-0 top-0" pointerEvents="box-none">
        <NativeMenu
          open={open}
          onClose={() => setOpen(false)}
          over="sheet"
          actions={site.choices.map((choice) => ({
            label: choice.title,
            selected: choice.url === site.chosen,
            onPress: () => choice.url !== site.chosen && onPick(choice.url),
          }))}
        >
          <View style={box} />
        </NativeMenu>
      </View>
    </View>
  );
}

/**
 * A Feed found but not yet added (FEED-208): its icon, name and site, then its newest Articles, or "No posts yet".
 * TalkBack reads the name and site, then the Articles in order. One of a site's several feeds names which, and its
 * name opens the site's menu (FEED-210).
 */
function PreviewView({ preview, site, onPick }: { preview: FeedPreview; site?: SiteFeeds; onPick: (url: string) => void }) {
  const { now } = useEnvironment();
  const host = hostOf(preview);
  const at = now();
  return (
    <View testID="feed-preview" className="gap-group">
      {site ? (
        <SiteFeedHeader preview={preview} site={site} onPick={onPick} />
      ) : (
        <View accessible aria-label={`${preview.title}, ${host}`} className="flex-row items-center gap-related">
          <PreviewFace preview={preview} line={host} />
        </View>
      )}
      {preview.articles.length === 0 ? (
        <AppText variant="label" aria-label="No posts yet" className="text-text-muted">
          No posts yet
        </AppText>
      ) : (
        <TonalGroup>
          {preview.articles.map((article) => (
            <PreviewRow key={`${article.publishedAt ?? ''}:${article.title ?? article.text}`} article={article} now={at} />
          ))}
        </TonalGroup>
      )}
    </View>
  );
}

/**
 * What pressing the sheet's button, or Go, does with what's typed (FEED-208): with a preview showing, adds the feed it
 * found, never the text typed; a form that previews looks first; any other adds. A Feed already followed, looked up
 * or added, closes the sheet on its chip with a quiet note (T22); one added empties the field for next time.
 */
function useSubmit(form: AddressForm, typed: string, { onFeed, onAdded }: { onFeed: (feedId: string) => void; onAdded: () => void }) {
  const { view, add, look, pick } = form;
  const adding = view.status === 'busy';
  // Another of a site's feeds on its way looks as the first did (FEED-210).
  const looking = view.status === 'looking' || (view.status === 'preview' && view.site?.picking !== undefined);
  // The preview shows only while the field still holds what was looked up: editing it drops the preview.
  const preview = view.status === 'preview' && view.typed === typed.trim() ? view.preview : null;

  const followed = (title: string, feedId: string) => {
    ToastAndroid.show(`You already follow ${title}.`, ToastAndroid.SHORT);
    onFeed(feedId);
  };
  const addFrom = async (address: string, links?: string[]) => {
    if (!address.trim() || adding) return;
    const outcome = await add(address, links);
    if (outcome.kind === 'already') followed(outcome.title, outcome.feedId);
    else if (outcome.kind === 'added') {
      onAdded();
      // Even if the sheet was swiped shut meanwhile: the Feed was found, so its chip opens.
      onFeed(outcome.feedId);
    }
  };
  const lookFrom = async (lookUp: NonNullable<AddressForm['look']>, links?: string[]) => {
    if (!typed.trim() || looking || adding) return;
    const outcome = await lookUp(typed, links);
    if (outcome.kind === 'already') followed(outcome.title, outcome.feedId);
  };
  // A page followed by its links is added by the groups its preview was found with (FEED-228).
  const chosenLinks = preview && view.status === 'preview' ? view.links : undefined;
  const submit = () => (preview ? addFrom(preview.feedUrl, chosenLinks) : look ? lookFrom(look) : addFrom(typed));
  /** A page's groups of links, shown only while the field still holds what was looked up (FEED-228). */
  const choosing = view.status === 'choose-links' && view.typed === typed.trim() ? view : null;
  /** Previews the page followed by the groups ticked (FEED-228). */
  const previewLinks = (links: string[]) => (look ? lookFrom(look, links) : Promise.resolve());
  /** Another of a site's feeds (FEED-210): a Feed already followed closes on its chip, as looking does (T22). */
  const pickFrom = async (url: string) => {
    if (!pick || looking || adding) return;
    const outcome = await pick(url);
    if (outcome.kind === 'already') followed(outcome.title, outcome.feedId);
  };
  // Nothing typed and no answer showing: the sheet's idle content may show (FEED-207).
  const resting = (view.status === 'idle' || view.status === 'preview') && !typed.trim();
  const site = preview && view.status === 'preview' ? view.site : undefined;
  return { adding, looking, preview, site, choosing, previews: look !== undefined, resting, submit, choose: addFrom, pickFrom, previewLinks };
}

/** The sheet's button's words; `heard`, what TalkBack hears it as under a preview of the Feed named. */
type SubmitLabels = { label: string; busyLabel: string; heard?: (title: string) => string };
/** What the sheet's button knows of where the form is up to. */
type SheetState = { adding: boolean; looking: boolean; previews: boolean };
/** A page's groups' button only ever previews (FEED-228). */
const PREVIEW_LABELS: SubmitLabels = { label: 'Preview', busyLabel: 'Looking…' };

/**
 * The sheet's button: Preview (Looking…) in a form that previews, else the form's own label (FEED-208); Adding… or
 * the form's busy label while it sends. Under a preview it's the form's label: Add Feed is heard with the Feed's name.
 */
function SheetButton({
  labels,
  state,
  previewed,
  disabled,
  onPress,
}: {
  labels: SubmitLabels;
  state: SheetState;
  previewed?: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { adding, looking, previews } = state;
  const resting = previews && previewed === undefined ? 'Preview' : labels.label;
  const busy = looking ? 'Looking…' : labels.busyLabel;
  return (
    <AppButton
      tone="primary"
      label={adding || looking ? busy : resting}
      accessibleName={previewed === undefined || adding || looking ? undefined : labels.heard?.(previewed)}
      onPress={onPress}
      busy={adding || looking}
      disabled={disabled}
    />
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
  submit: SubmitLabels;
  testID: string;
};

/**
 * A sheet that takes a website or feed URL (FEE-45, Q32): adding a Feed, or giving one a new address (FEE-129). What's
 * typed stays while the sheet is closed, for the next time it opens; a Feed found, or one already followed, closes it
 * on that Feed's chip (`onFeed`), a followed one with a quiet note naming it (T22).
 */
function AddressSheet({ open, onClose, onFeed, form, heading, hint, placeholder, idle, submit: labels, testID }: AddressSheetProps) {
  const { view } = form;
  // A preview kept from before the sheet last closed brings back what was typed for it (D33).
  const [typed, setTyped] = useState(view.status === 'preview' || view.status === 'choose-links' ? view.typed : '');
  // The field keeps its own text natively; after a Feed is found it starts afresh, empty.
  const [adds, setAdds] = useState(0);
  const { height } = useWindowDimensions();
  const flow = useSubmit(form, typed, {
    onFeed,
    onAdded: () => {
      setTyped('');
      setAdds((count) => count + 1);
    },
  });
  const { adding, looking, preview, site, choosing, resting, submit, choose, pickFrom, previewLinks } = flow;
  // A site's feed that failed to come leaves the one shown, and says why (FEED-210).
  const reason = view.status === 'error' ? view.reason : site?.failed;
  const error = reason ? ERRORS[reason] : null;

  return (
    <NativeSheet open={open} onClose={onClose}>
      {/* Most of the screen at most: a site can offer up to ten feeds, and the largest font needs room (Q16). */}
      <View style={{ maxHeight: height * SHEET_MAX }}>
        <ScrollView testID={testID} style={{ flexGrow: 0 }} keyboardShouldPersistTaps="handled">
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
              editable={!adding && !looking}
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
                  <Choice key={choice.url} choice={choice} onChoose={(url) => void choose(url)} />
                ))}
              </View>
            ) : null}
            {choosing ? <LinkChoices key={choosing.typed} groups={choosing.groups} state={flow} onPreview={(links) => void previewLinks(links)} /> : null}
            {preview ? <PreviewView preview={preview} site={site} onPick={(url) => void pickFrom(url)} /> : null}
            {preview || choosing ? null : <SheetButton labels={labels} state={flow} disabled={!typed.trim()} onPress={() => void submit()} />}
            {resting ? idle : null}
          </View>
        </ScrollView>
        {/* Under a preview, Add Feed stays out of its scrolling, in reach however long it runs (FEED-208, Q16). */}
        {preview ? (
          <View className="px-edge pb-section pt-related">
            <SheetButton labels={labels} state={flow} previewed={preview.title} onPress={() => void submit()} />
          </View>
        ) : null}
      </View>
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
      submit={{ label: 'Add Feed', busyLabel: 'Adding…', heard: (title) => `Add ${title}` }}
      testID="add-feed-sheet"
    />
  );
}

/**
 * A not-updating Feed's new address (FEE-129), previewed as Add a Feed previews (FEED-211), then moved to the feed the
 * preview found; the Feed keeps its name and Articles. It starts empty and suggests nothing, so nothing in it reads as
 * the old address (Q9).
 */
export function NewAddressSheet({ feed, ...props }: SheetProps & { feed: { id: string; title: string } }) {
  return (
    <AddressSheet
      {...props}
      form={useNewAddress(feed.id)}
      heading={`New address for ${feed.title}`}
      hint="Its name and Articles stay."
      submit={{ label: 'Use this address', busyLabel: 'Moving…' }}
      testID="new-address-sheet"
    />
  );
}
