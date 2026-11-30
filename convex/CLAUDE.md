## Reading Convex's source

Convex isn't vendored: its npm packages already ship their TypeScript source at the exact installed version. For an exact Convex API signature or behaviour, read it there rather than guessing, even though `node_modules` is gitignored:

- `node_modules/convex/src/`: the server API (`server/`), validators (`values/`), the React client (`react/`).
- `node_modules/@convex-dev/auth/src/` and `node_modules/@convex-dev/rate-limiter/src/`: the components feedSmith uses.
- `node_modules/convex-test/dist/`: compiled JavaScript only, still readable.

For patterns (limits, indexes, auth checks), the `convex` skills come first; for the live deployment (functions, data, logs), use the Convex MCP tools.

## Learning more about Effect

This repository uses the Effect Typescript library. Its source, at the exact version installed, is vendored in `repos/effect/` (T38).

Before writing any Effect code, first read `repos/effect/LLMS.md` **completely**, and follow the links in it when required.

Then treat `repos/effect/` as the source of truth for Effect patterns: before using an API, read its module in `repos/effect/packages/effect/src/` and how its tests use it in `repos/effect/packages/effect/test/`. Topic guides sit beside them (`SCHEMA.md`, `CONFIG.md`, `HTTPAPI.md`, …), and `repos/effect/ai-docs/` holds worked examples. Prefer what you find there over memory, web search or `node_modules`.

### House rules (T44)

- Convex is the core: storage, transactions, scheduling, live queries, auth. Effect owns the messy edge: fetching, parsing untrusted content, retries, deadlines, cancelling.
- Effect programs live in `convex/lib/`; Convex functions are thin shells that run them (`Effect.runPromise(… .pipe(Effect.provide(…)))`).
- Each outside dependency is one service (today `FeedHttp`). Typed errors become the reasons Users see in one place (`REASONS` in `convex/lib/feed/fetch.ts`).
- Decode untrusted JSON with `Schema`; keep expected failures typed and handle defects apart (`Effect.catchDefect`).
- Run server programs on `ServerLayer` and log only with `Effect.log*` (annotate ids, never URLs): its logger scrubs URLs from every line (T45, Q9). Lint forbids `console` in `convex/lib/feed/`.
- Never wrap Convex queries, mutations or crons in Effect, never replace Convex validators with Schema, and never use Effect in the app (`src/`). Lint refuses `effect` in `src/` and any import from `repos/`.

