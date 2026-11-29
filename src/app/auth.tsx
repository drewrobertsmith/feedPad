import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect, useEffectEvent } from 'react';

import { useAuth } from '@/auth/auth-context';

/**
 * The return link, feedsmith://auth, lands here with Convex Auth's one-time code or
 * its error. Sign-in finishes in the auth provider; the guard then shows the right screen.
 */
export default function AuthReturnRoute() {
  const { convexAuthCode, convexAuthError } = useLocalSearchParams<{ convexAuthCode?: string; convexAuthError?: string }>();
  const { session, completeSignIn } = useAuth();

  // Once per link; the provider redeems each code only once.
  const complete = useEffectEvent((code?: string, error?: string) => completeSignIn({ code, error }));
  useEffect(() => {
    complete(convexAuthCode, convexAuthError);
  }, [convexAuthCode, convexAuthError]);

  return <Redirect href={session === 'signed-in' ? '/' : '/sign-in'} />;
}
