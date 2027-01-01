import { screen, userEvent } from '@testing-library/react-native';

import { createWorld, type WorldSpec } from '@/worlds/world';
import { renderWorld } from '../../../test/world-router';

/** How tall each control is drawn at the default font size, where that's under Android's 48 (FEED-240). */
const DRAWN: readonly (readonly [string, WorldSpec, { role: 'tab' | 'button' | 'link'; name: string | RegExp }, number])[] = [
  ['a chip', { colorScheme: 'dark', feeds: 'some' }, { role: 'tab', name: 'The Verge' }, 40],
  ['an ordinary button', { colorScheme: 'dark', section: 'article' }, { role: 'button', name: 'Open original' }, 40],
  ["an Article's Feed", { colorScheme: 'dark', section: 'article' }, { role: 'link', name: /open its Articles$/ }, 18],
  ['the way to what an Article leaves out', { colorScheme: 'dark', section: 'article', article: 'omitted' }, { role: 'link', name: 'Open original' }, 18],
  ["a post's source", { colorScheme: 'dark', section: 'article', article: 'posts' }, { role: 'link', name: /JD Vance, @VP, view on X$/ }, 26],
  ["a site's feeds", { colorScheme: 'dark', addFeed: 'site' }, { role: 'button', name: /feeds on this site$/ }, 42],
];

test.each(DRAWN)('%s takes a touch at least 48 tall', async (_, spec, { role, name }, drawn) => {
  const world = createWorld(spec);
  await renderWorld(world);
  // What a site's feeds are on is a sheet.
  if (spec.addFeed) await userEvent.press(await screen.findByRole('button', { name: 'Add a Feed' }));
  const [control] = await screen.findAllByRole(role, { name });
  const slop = control.props.hitSlop as number | { top: number; bottom: number } | undefined;
  const [top, bottom] = typeof slop === 'object' ? [slop.top, slop.bottom] : [slop ?? 0, slop ?? 0];
  expect(drawn + top + bottom).toBeGreaterThanOrEqual(48);
  world.dispose();
});
