import { Schema } from 'effect';

/** Why adding or fetching a Feed failed. Each maps to one message the app shows. */
export class InvalidUrl extends Schema.TaggedError<InvalidUrl>()('InvalidUrl', {}) {}
export class Unreachable extends Schema.TaggedError<Unreachable>()('Unreachable', {}) {}
/** The site answered, and refused feedPad (401 or 403). The app shows it as unreachable (FEE-162). */
export class Blocked extends Schema.TaggedError<Blocked>()('Blocked', {}) {}
/**
 * The site said "slow down" (429 or 503) on every try (FEED-171). `retryAfterMs`: how long its Retry-After asked
 * feedPad to wait, from when it answered; absent when it didn't say. It sets the next check, never a wait inside a fetch.
 */
export class RateLimited extends Schema.TaggedError<RateLimited>()('RateLimited', { retryAfterMs: Schema.optionalKey(Schema.Number) }) {}
/** The site answered that nothing is there (404 or 410). A Feed shows it as unreachable; a handle as not found (FEED-181). */
export class NotFound extends Schema.TaggedError<NotFound>()('NotFound', {}) {}
export class Timeout extends Schema.TaggedError<Timeout>()('Timeout', {}) {}
export class TooLarge extends Schema.TaggedError<TooLarge>()('TooLarge', {}) {}
export class NotAFeed extends Schema.TaggedError<NotAFeed>()('NotAFeed', {}) {}

export type FetchError = InvalidUrl | Unreachable | NotFound | RateLimited | Blocked | Timeout | TooLarge;
