import { Schema } from 'effect';

/** Why adding or fetching a Feed failed. Each maps to one message the app shows. */
export class InvalidUrl extends Schema.TaggedError<InvalidUrl>()('InvalidUrl', {}) {}
export class Unreachable extends Schema.TaggedError<Unreachable>()('Unreachable', {}) {}
/** The site answered, and refused feedSmith (401 or 403). The app shows it as unreachable (FEE-162). */
export class Blocked extends Schema.TaggedError<Blocked>()('Blocked', {}) {}
export class Timeout extends Schema.TaggedError<Timeout>()('Timeout', {}) {}
export class TooLarge extends Schema.TaggedError<TooLarge>()('TooLarge', {}) {}
export class NotAFeed extends Schema.TaggedError<NotAFeed>()('NotAFeed', {}) {}

export type FetchError = InvalidUrl | Unreachable | Blocked | Timeout | TooLarge;
