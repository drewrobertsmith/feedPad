import type { FetchFailure } from '../../convex/lib/feed/validators';

const REASONS: Record<FetchFailure, string> = {
  unreachable: 'The site couldn’t be reached.',
  timeout: 'The site took too long to answer.',
  'not-a-feed': 'There’s no feed at this address any more.',
  'too-large': 'It sent more than feedPad reads.',
  'invalid-url': 'Its address no longer works.',
};

/** Whether the address itself is what's wrong, so a new one is the likelier fix (D85). */
export const needsNewAddress = (reason: FetchFailure) => reason === 'not-a-feed' || reason === 'invalid-url';

/** Why a Feed is not updating, in plain words (FEE-127). Never its address (Q9). */
export function notUpdatingReason(reason: FetchFailure): string {
  return REASONS[reason];
}
