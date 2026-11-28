import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';

import { usePlaceKeeper } from '@/navigation/place-context';
import { FeedsScreen } from '@/screens/feeds-screen';

/**
 * Feeds, with the chosen chip from the link (`?feed=`); the screen checks it's one of the User's (Q25). Opened from
 * the launcher, it starts where you left it (FEE-130): the chip (the screen holds it until you choose one), the
 * list's place, and the Article you were reading, opened again over Feeds.
 */
export default function FeedsRoute() {
  const params = useLocalSearchParams<{ feed?: string }>();
  const feed = typeof params.feed === 'string' ? params.feed : undefined;
  const keeper = usePlaceKeeper();
  const [startAtOffset] = useState(() => keeper.restored?.listOffset || undefined);
  // The hook's router, not the global one: it queues navigation from this first effect, before the root binds.
  const router = useRouter();
  useEffect(() => {
    const article = keeper.takeRestoredArticle();
    if (article) router.push(`/article/${article}`);
  }, [router, keeper]);
  return <FeedsScreen feed={feed} startAtOffset={startAtOffset} />;
}
