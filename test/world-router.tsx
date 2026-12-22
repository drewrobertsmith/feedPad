import { act, fireEvent } from '@testing-library/react-native';
import { renderRouter, screen } from 'expo-router/testing-library';
import { useState } from 'react';

import FeedsRoute from '@/app/index';
import ArticleRoute from '@/app/article/[id]';
import AuthReturnRoute from '@/app/auth';
import GalleryRoute from '@/app/gallery';
import SignInRoute from '@/app/sign-in';
import type { Auth } from '@/auth/auth-context';
import { AppRoot } from '@/navigation/app-root';
import type { World } from '@/worlds/world';

let setAuth: (change: (auth: Auth) => Auth) => void;

/** Signs the rendered world in or out while it's open, as Convex Auth does. */
export const changeSession = (session: Auth['session']) => act(async () => setAuth((auth) => ({ ...auth, session })));

function WorldRoot({ world }: { world: World }) {
  const [auth, set] = useState(world.auth);
  setAuth = set;
  return <AppRoot environment={world.environment} auth={auth} feeds={world.feeds} place={world.place} themeChoice={world.themeChoice} />;
}

/** Renders the whole app, every route, in a world. */
export function renderWorld(world: World, initialUrl: string = world.initialUrl) {
  return renderRouter(
    {
      _layout: () => <WorldRoot world={world} />,
      index: FeedsRoute,
      'article/[id]': ArticleRoute,
      'sign-in': SignInRoute,
      auth: AuthReturnRoute,
      gallery: GalleryRoute,
    },
    { initialUrl },
  );
}

/**
 * Legend List shows its rows once its scroll view and each row report a size, as they do at
 * once on a phone; Jest has no layout, so the test reports them.
 */
export async function layOutList(testID: string) {
  const list = screen.queryByTestId(testID);
  if (!list) return;
  const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 412, height } } });
  await act(async () => fireEvent(list, 'layout', layout(915)));
  for (const row of screen.queryAllByRole('link')) {
    let node = row.parent;
    while (node && !node.props.onLayout) node = node.parent;
    if (node) await act(async () => fireEvent(node!, 'layout', layout(112)));
  }
}
