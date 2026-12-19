/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as account from "../account.js";
import type * as articles from "../articles.js";
import type * as auth from "../auth.js";
import type * as crons from "../crons.js";
import type * as extract from "../extract.js";
import type * as extractPages from "../extractPages.js";
import type * as feeds from "../feeds.js";
import type * as http from "../http.js";
import type * as lib_account from "../lib/account.js";
import type * as lib_appReturn from "../lib/appReturn.js";
import type * as lib_authErrors from "../lib/authErrors.js";
import type * as lib_currentUser from "../lib/currentUser.js";
import type * as lib_deleteArticles from "../lib/deleteArticles.js";
import type * as lib_feed_add from "../lib/feed/add.js";
import type * as lib_feed_blocks from "../lib/feed/blocks.js";
import type * as lib_feed_code from "../lib/feed/code.js";
import type * as lib_feed_dates from "../lib/feed/dates.js";
import type * as lib_feed_decoder from "../lib/feed/decoder.js";
import type * as lib_feed_decoderLive from "../lib/feed/decoderLive.js";
import type * as lib_feed_discover from "../lib/feed/discover.js";
import type * as lib_feed_errors from "../lib/feed/errors.js";
import type * as lib_feed_extract from "../lib/feed/extract.js";
import type * as lib_feed_face from "../lib/feed/face.js";
import type * as lib_feed_fetch from "../lib/feed/fetch.js";
import type * as lib_feed_find from "../lib/feed/find.js";
import type * as lib_feed_fixtures_latin from "../lib/feed/fixtures/latin.js";
import type * as lib_feed_fixtures_png from "../lib/feed/fixtures/png.js";
import type * as lib_feed_http from "../lib/feed/http.js";
import type * as lib_feed_links from "../lib/feed/links.js";
import type * as lib_feed_name from "../lib/feed/name.js";
import type * as lib_feed_nesting from "../lib/feed/nesting.js";
import type * as lib_feed_pace from "../lib/feed/pace.js";
import type * as lib_feed_parse from "../lib/feed/parse.js";
import type * as lib_feed_post from "../lib/feed/post.js";
import type * as lib_feed_record from "../lib/feed/record.js";
import type * as lib_feed_returns from "../lib/feed/returns.js";
import type * as lib_feed_robots from "../lib/feed/robots.js";
import type * as lib_feed_server from "../lib/feed/server.js";
import type * as lib_feed_sizes from "../lib/feed/sizes.js";
import type * as lib_feed_store from "../lib/feed/store.js";
import type * as lib_feed_streamed from "../lib/feed/streamed.js";
import type * as lib_feed_thumbhash from "../lib/feed/thumbhash.js";
import type * as lib_feed_thumbnails from "../lib/feed/thumbnails.js";
import type * as lib_feed_timer from "../lib/feed/timer.js";
import type * as lib_feed_typed from "../lib/feed/typed.js";
import type * as lib_feed_userAgent from "../lib/feed/userAgent.js";
import type * as lib_feed_validators from "../lib/feed/validators.js";
import type * as lib_feed_video from "../lib/feed/video.js";
import type * as lib_log from "../lib/log.js";
import type * as lib_signUp from "../lib/signUp.js";
import type * as rateLimits from "../rateLimits.js";
import type * as refresh from "../refresh.js";
import type * as thumbhashStore from "../thumbhashStore.js";
import type * as thumbhashes from "../thumbhashes.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  account: typeof account;
  articles: typeof articles;
  auth: typeof auth;
  crons: typeof crons;
  extract: typeof extract;
  extractPages: typeof extractPages;
  feeds: typeof feeds;
  http: typeof http;
  "lib/account": typeof lib_account;
  "lib/appReturn": typeof lib_appReturn;
  "lib/authErrors": typeof lib_authErrors;
  "lib/currentUser": typeof lib_currentUser;
  "lib/deleteArticles": typeof lib_deleteArticles;
  "lib/feed/add": typeof lib_feed_add;
  "lib/feed/blocks": typeof lib_feed_blocks;
  "lib/feed/code": typeof lib_feed_code;
  "lib/feed/dates": typeof lib_feed_dates;
  "lib/feed/decoder": typeof lib_feed_decoder;
  "lib/feed/decoderLive": typeof lib_feed_decoderLive;
  "lib/feed/discover": typeof lib_feed_discover;
  "lib/feed/errors": typeof lib_feed_errors;
  "lib/feed/extract": typeof lib_feed_extract;
  "lib/feed/face": typeof lib_feed_face;
  "lib/feed/fetch": typeof lib_feed_fetch;
  "lib/feed/find": typeof lib_feed_find;
  "lib/feed/fixtures/latin": typeof lib_feed_fixtures_latin;
  "lib/feed/fixtures/png": typeof lib_feed_fixtures_png;
  "lib/feed/http": typeof lib_feed_http;
  "lib/feed/links": typeof lib_feed_links;
  "lib/feed/name": typeof lib_feed_name;
  "lib/feed/nesting": typeof lib_feed_nesting;
  "lib/feed/pace": typeof lib_feed_pace;
  "lib/feed/parse": typeof lib_feed_parse;
  "lib/feed/post": typeof lib_feed_post;
  "lib/feed/record": typeof lib_feed_record;
  "lib/feed/returns": typeof lib_feed_returns;
  "lib/feed/robots": typeof lib_feed_robots;
  "lib/feed/server": typeof lib_feed_server;
  "lib/feed/sizes": typeof lib_feed_sizes;
  "lib/feed/store": typeof lib_feed_store;
  "lib/feed/streamed": typeof lib_feed_streamed;
  "lib/feed/thumbhash": typeof lib_feed_thumbhash;
  "lib/feed/thumbnails": typeof lib_feed_thumbnails;
  "lib/feed/timer": typeof lib_feed_timer;
  "lib/feed/typed": typeof lib_feed_typed;
  "lib/feed/userAgent": typeof lib_feed_userAgent;
  "lib/feed/validators": typeof lib_feed_validators;
  "lib/feed/video": typeof lib_feed_video;
  "lib/log": typeof lib_log;
  "lib/signUp": typeof lib_signUp;
  rateLimits: typeof rateLimits;
  refresh: typeof refresh;
  thumbhashStore: typeof thumbhashStore;
  thumbhashes: typeof thumbhashes;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authGoogle: import("@convex-dev/auth/components/google/_generated/component.js").ComponentApi<"authGoogle">;
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
};
