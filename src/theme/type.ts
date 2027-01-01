import type { TextStyle } from 'react-native';

/**
 * The type scale (D6). Instrument Sans carries everything the app says; Literata, drawn for
 * long reading on screens, carries everything an Article's author wrote: its headline,
 * Subtitle (the deck), subheads and text; JetBrains Mono carries its code. Family names are the Android XML font families the
 * expo-font plugin embeds (app.json), so `fontWeight` and `fontStyle` pick a real cut.
 */
export const typeScale = {
  /** Feeds' title, its one large element (FEED-237). Weight 600 is the heaviest cut the app embeds. */
  display: { fontFamily: 'InstrumentSans', fontWeight: '600', fontSize: 40, lineHeight: 46, letterSpacing: -0.8 },
  title: { fontFamily: 'InstrumentSans', fontWeight: '600', fontSize: 24, lineHeight: 30 },
  label: { fontFamily: 'InstrumentSans', fontWeight: '500', fontSize: 13, lineHeight: 18 },
  /** A chip's name (FEED-234). */
  chip: { fontFamily: 'InstrumentSans', fontWeight: '500', fontSize: 14, lineHeight: 20 },
  /** A row in a menu or sheet that does something: Sign out (FEE-35). */
  action: { fontFamily: 'InstrumentSans', fontWeight: '500', fontSize: 16, lineHeight: 24 },
  reading: { fontFamily: 'Literata', fontWeight: '400', fontSize: 19, lineHeight: 31 },
  /** An Article's headline: the Reading view's one large element. */
  headline: { fontFamily: 'Literata', fontWeight: '600', fontSize: 30, lineHeight: 38 },
  /** An Article's Subtitle under its headline. */
  deck: { fontFamily: 'Literata', fontWeight: '400', fontSize: 20, lineHeight: 30 },
  /** An Article's Subtitle in a list row: the author's words, small (FEE-42, Q29). */
  summary: { fontFamily: 'Literata', fontWeight: '400', fontSize: 15, lineHeight: 22 },
  /** A heading inside an Article's text. */
  subhead: { fontFamily: 'Literata', fontWeight: '600', fontSize: 22, lineHeight: 30 },
  /** Code in an Article (FEE-149): JetBrains Mono, drawn for reading code, a step smaller than the text it sits in. */
  code: { fontFamily: 'JetBrainsMono', fontWeight: '400', fontSize: 14, lineHeight: 22 },
} as const satisfies Record<string, TextStyle>;

export type TypeVariant = keyof typeof typeScale;
