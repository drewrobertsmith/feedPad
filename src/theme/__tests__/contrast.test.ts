import { DEPTH_LEVELS, depth, depthStyle, ON_CHOSEN, rippleColor, type DepthLevel } from '@/theme/depth';
import { googleButton } from '@/theme/google';
import { CODE_ROLES, codeThemes, contrastRatio, menuFace, palette, TEXT_ROLES, SURFACE_ROLES, themes } from '@/theme/tokens';

describe('contrastRatio', () => {
  test('matches known WCAG ratios', () => {
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 1);
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 1);
    // Worked out in FEE-18's notes.
    expect(contrastRatio('#CBB07B', '#1D2532')).toBeCloseTo(7.36, 1);
    expect(contrastRatio('#CBB07B', '#F3ECDD')).toBeCloseTo(1.78, 1);
    expect(contrastRatio('#50716C', '#1D2532')).toBeCloseTo(2.88, 1);
  });
});

describe.each(['dark', 'light'] as const)('%s theme', (name) => {
  const theme = themes[name];

  const pairs = TEXT_ROLES.flatMap((text) => SURFACE_ROLES.map((surface) => [text, surface] as const));

  test.each(pairs)('%s on %s meets WCAG AA (4.5:1)', (text, surface) => {
    expect(contrastRatio(theme[text], theme[surface])).toBeGreaterThanOrEqual(4.5);
  });
});

test('dark theme is built on Midnight with cream text', () => {
  expect(themes.dark.background).toBe('#1D2532');
  expect(themes.dark.text).toBe(palette.cream);
});

test('Gold is the dark accent, and light mode uses a darker gold', () => {
  expect(themes.dark.accent).toBe('#CBB07B');
  expect(themes.light.accent).not.toBe('#CBB07B');
});

test('Sage is never a text colour on Midnight', () => {
  for (const role of TEXT_ROLES) {
    expect(themes.dark[role]).not.toBe('#50716C');
  }
});

// Q14: Google's own button (D10) keeps its label readable in both themes.
test.each(['dark', 'light'] as const)('the Google button label meets WCAG AA in %s', (scheme) => {
  const { label, background } = googleButton[scheme];
  expect(contrastRatio(label, background)).toBeGreaterThanOrEqual(4.5);
});

// Q14: a control's boundary reaches 3:1 against what's around it. The Add Feed field and
// AppButton draw theirs in textMuted, on the background and on a surface.
test.each(['dark', 'light'] as const)('control boundaries reach 3:1 in %s', (scheme) => {
  const theme = themes[scheme];
  expect(contrastRatio(theme.textMuted, theme.background)).toBeGreaterThanOrEqual(3);
  expect(contrastRatio(theme.textMuted, theme.surface)).toBeGreaterThanOrEqual(3);
});

// D19: one colour means "destroys data", in both themes, readable on every surface it can sit on.
test.each(['dark', 'light'] as const)('the destructive colour reads at 4.5:1 on every %s surface (D19)', (scheme) => {
  const theme = themes[scheme];
  expect(theme.destructive).toBeDefined();
  expect(theme.destructive).not.toBe(theme.accent);
  for (const surface of SURFACE_ROLES) {
    expect(contrastRatio(theme.destructive, theme[surface])).toBeGreaterThanOrEqual(4.5);
  }
});

// Gold, the accent, carries text in the page's background colour, and marks on the background.
test.each(['dark', 'light'] as const)('background on Gold reads at 4.5:1, and a Gold mark reaches 3:1, in %s (Q14)', (scheme) => {
  const theme = themes[scheme];
  expect(contrastRatio(theme.background, theme.accent)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(theme.accent, theme.surface)).toBeGreaterThanOrEqual(3);
});

// FEE-126: a Feed that's not updating carries a warning glyph in its chip's label tone, notched into the page
// colour on the chip's corner, so it reaches 3:1 on the page in both themes, chosen or not (Q14).
test.each(['dark', 'light'] as const)('the not-updating badge reaches 3:1 on the page in %s', (scheme) => {
  const theme = themes[scheme];
  for (const tone of ['textMuted', 'accent'] as const) {
    expect(contrastRatio(theme[tone], theme.background)).toBeGreaterThanOrEqual(3);
  }
});

/**
 * What's drawn on each face (FEED-234): labels, which read at 4.5:1, and icons alone, at 3:1 (Q14). Only the pairs in use,
 * since Gold's own labels aren't the theme's. A level added without its pairs doesn't compile, or fails below.
 */
const DRAWN_ON: Record<DepthLevel, (scheme: 'dark' | 'light') => { labels: string[]; icons?: string[] }> = {
  soft: (scheme) => ({ labels: [themes[scheme].text, themes[scheme].textMuted, themes[scheme].accent, themes[scheme].destructive] }),
  raised: (scheme) => ({ labels: [themes[scheme].text, themes[scheme].textMuted], icons: [themes[scheme].destructive] }),
  pressed: (scheme) => ({ labels: [themes[scheme].text, themes[scheme].textMuted, themes[scheme].accent, themes[scheme].destructive] }),
  inset: (scheme) => ({ labels: [themes[scheme].text, themes[scheme].textMuted] }),
  tonal: (scheme) => ({ labels: [themes[scheme].text, themes[scheme].textMuted] }),
  chosen: () => ({ labels: [ON_CHOSEN.text], icons: [ON_CHOSEN.destructive] }),
};

// Q14 (D26): a control is found by its label, which reads at 4.5:1 on its own face at every depth level (FEE-74).
describe.each(['dark', 'light'] as const)('depth in %s', (scheme) => {
  const theme = themes[scheme];
  test.each(DEPTH_LEVELS)('every label drawn on the %s face reads at 4.5:1, and every icon at 3:1', (level) => {
    const face = depth[scheme][level].face;
    const { labels, icons = [] } = DRAWN_ON[level](scheme);
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) expect(contrastRatio(label, face)).toBeGreaterThanOrEqual(4.5);
    for (const icon of icons) expect(contrastRatio(icon, face)).toBeGreaterThanOrEqual(3);
  });

  // FEED-234: chips are flat; Gold and a squarer corner mark the chosen one, not a shadow.
  test.each(['tonal', 'chosen'] as const)('the %s level casts no shadow', (level) => {
    expect(depth[scheme][level].shadow.alpha).toBe(0);
  });

  // FEED-176: the floating button is icon-only, so its + identifies it: 3:1 on its raised face, and its face
  // pressed under the finger (Q14).
  test.each(['raised', 'pressed'] as const)("the floating button's + reads at 3:1 on its %s face", (level) => {
    expect(contrastRatio(theme.text, depth[scheme][level].face)).toBeGreaterThanOrEqual(3);
  });

  test('raised stands one level above soft: a deeper, longer shadow', () => {
    const { soft, raised } = depth[scheme];
    expect(raised.shadow.blur).toBeGreaterThan(soft.shadow.blur);
    expect(raised.shadow.y).toBeGreaterThan(soft.shadow.y);
  });

  // A face is a step off the page, so a control reads as an object even before its shadow does (D27).
  // It needn't reach 3:1 against it: the label identifies the control (D26).
  test.each(DEPTH_LEVELS)('the %s face is never the page colour', (level) => {
    expect(contrastRatio(depth[scheme][level].face, theme.background)).toBeGreaterThan(1.03);
  });

  // FEE-83: inset is set into the page, not standing on it, so its face is darker than the page in both
  // themes, and a soft chip inside a tray stands clear of it.
  test('inset sits below the page: a darker face, distinct from a soft chip\'s', () => {
    expect(DEPTH_LEVELS).toContain('inset');
    const { inset, soft } = depth[scheme];
    expect(contrastRatio(inset.face, palette.black)).toBeLessThan(contrastRatio(theme.background, palette.black));
    expect(contrastRatio(inset.face, soft.face)).toBeGreaterThan(1.03);
  });

  test('pressed sinks: no shadow', () => {
    expect(depth[scheme].pressed.shadow.alpha).toBe(0);
  });

  // D29: Android's terms. Material lights no surface from above, so there's no gradient or top-edge
  // sheen, only a tonal face and a soft shadow; and a press shows Android's ripple.
  test.each(DEPTH_LEVELS.filter((level) => level !== 'inset'))(
    'the %s level is a face and a shadow below only, in Material\'s terms',
    (level) => {
      const style = depthStyle(scheme, level);
      expect(style).not.toHaveProperty('backgroundImage');
      expect(style.boxShadow).toHaveLength(1);
      expect(style.boxShadow).not.toEqual([expect.objectContaining({ inset: true })]);
    },
  );

  // FEE-83: the shadow reversed. A soft inner shadow falls from the top edge, and nothing casts below.
  test('the inset level is a face and a soft inner shadow along the top edge only, in Material\'s terms', () => {
    const style = depthStyle(scheme, 'inset');
    expect(style).not.toHaveProperty('backgroundImage');
    expect(style.boxShadow).toEqual([
      expect.objectContaining({ inset: true, offsetX: 0, offsetY: expect.any(Number), blurRadius: expect.any(Number) }),
    ]);
    // Falls from the top edge (down, not up), soft (blurred past its offset) and there to see.
    const { shadow } = depth[scheme].inset;
    expect(shadow.y).toBeGreaterThan(0);
    expect(shadow.blur).toBeGreaterThan(shadow.y);
    expect(shadow.alpha).toBeGreaterThan(0);
  });

  test('the ripple is the text colour at Material\'s pressed-state strength', () => {
    // Cream on Midnight, Midnight on cream, each at 10%.
    expect(rippleColor(scheme)).toBe({ dark: 'rgba(243, 236, 221, 0.1)', light: 'rgba(29, 37, 50, 0.1)' }[scheme]);
  });

  test('on Gold, the ripple is Midnight in both themes, as its label is (FEED-234)', () => {
    expect(rippleColor(scheme, 'chosen')).toBe('rgba(29, 37, 50, 0.1)');
  });
});

// FEE-149, Q14 and Q30: code's colours read at 4.5:1 on the code surface, and mean only a token's role, so they never
// borrow Gold (active or yours, D5) or brick (destroys data, D19).
describe.each(['dark', 'light'] as const)('code in the %s theme', (scheme) => {
  const code = codeThemes[scheme];
  test.each(['text', ...CODE_ROLES] as const)('%s reads at 4.5:1 on the code surface', (role) => {
    expect(contrastRatio(code[role], code.surface)).toBeGreaterThanOrEqual(4.5);
  });
  test.each(CODE_ROLES)("%s isn't Gold or brick, and differs from the text", (role) => {
    expect([themes[scheme].accent, themes[scheme].destructive, code.text]).not.toContain(code[role]);
  });
  test('the code surface sets the block apart from the page', () => {
    expect(code.surface).not.toBe(themes[scheme].background);
  });
});

describe.each(['dark', 'light'] as const)("a menu's tone, %s (FEED-210)", (scheme) => {
  test('over a sheet, it is lighter than the sheet, and its words read at 4.5:1 (Q14)', () => {
    const face = menuFace(scheme, 'sheet');
    expect(face.background).not.toBe(themes[scheme].surface);
    expect(contrastRatio(face.background, '#FFFFFF')).toBeLessThan(contrastRatio(themes[scheme].surface, '#FFFFFF'));
    expect(contrastRatio(face.text, face.background)).toBeGreaterThanOrEqual(4.5);
  });

  test("over the page, it is the theme's surface, where Remove's brick still reads at 4.5:1 (Q14, D19)", () => {
    const face = menuFace(scheme, 'page');
    expect(face.background).toBe(themes[scheme].surface);
    expect(contrastRatio(face.destructive, face.background)).toBeGreaterThanOrEqual(4.5);
  });
});
