# Musician Finder

[![CI/CD](https://github.com/sekkond2004/musician-finder/actions/workflows/ci.yml/badge.svg)](https://github.com/sekkond2004/musician-finder/actions/workflows/ci.yml)
[![Uptime](https://github.com/sekkond2004/musician-finder/actions/workflows/uptime.yml/badge.svg)](https://github.com/sekkond2004/musician-finder/actions/workflows/uptime.yml)

Musician Finder helps local musicians find each other. Musicians build a profile, **search for people nearby** by instrument, genre, skill level and distance, browse **band "looking for" listings**, and **message each other inside the app**, so nobody has to hand out a phone number or email address to a stranger. Anyone who sends unwanted messages can be **blocked and reported**.

**Live app:** https://musician-finder.onrender.com
**Jira:** [Musician Finder – Ekko Nguyen (MFEN)](https://ic-team-s6hm98ws.atlassian.net/jira/software/projects/MFEN/boards/3)

> **Try it without signing up:** log in with `demo@musicianfinder.test` / `DemoPass123`. The demo account has listings, a read conversation and an unread one.
> The free Render instance sleeps after 15 minutes without traffic, so the first page load can take up to a minute.

![Band listings near you](docs/screenshots/11-listings.png)

---

## Contents

- [The problem](#the-problem)
- [Features](#features)
- [Screenshots](#screenshots)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
- [Usage](#usage)
- [Architecture](#architecture)
- [Design patterns](#design-patterns)
- [Testing](#testing)
- [CI/CD pipeline](#cicd-pipeline)
- [Deployment and monitoring](#deployment-and-monitoring)
- [Git workflow](#git-workflow)
- [Troubleshooting](#troubleshooting)
- [Known limitations](#known-limitations)
- [Future improvements](#future-improvements)

---

## The problem

Musicians looking for bandmates usually scroll old Facebook posts, Craigslist ads or flyers on a rehearsal-space wall. None of these let you filter by instrument, skill level and distance at once, and replying usually means giving your phone number or email to someone you've never met. Musician Finder puts searchable profiles, band listings and private messaging in one place, and never shows anyone's email address or ZIP code.

## Features

All ten user stories from the project plan are complete. Sprint history is on the [Jira board](https://ic-team-s6hm98ws.atlassian.net/jira/software/projects/MFEN/boards/3).

| Sprint | Jira | User story | What works |
| --- | --- | --- | --- |
| 1 | MFEN-1 | **Register an account** | Email and password (8+ characters). Duplicate emails are rejected (case-insensitive). Passwords are stored only as salted scrypt hashes. New users land on profile setup. |
| 1 | MFEN-2 | **Log in and log out** | 7-day `HttpOnly`, `SameSite=Lax` (`Secure` in production) session. Wrong credentials get one generic error. **5 failures in 15 minutes lock login for 15 minutes.** Logout ends the session on the server, and the back button can't reopen signed-in pages. |
| 1 | MFEN-3 | **Build a musician profile** | Display name, instruments each with a skill level, genres, ZIP, availability, bio and up to 3 recording links. Required fields and unknown ZIPs are rejected without saving. |
| 1 | MFEN-4 | **Search for musicians** | Filter by instrument, genre, skill level and 5/10/25/50-mile distance. Nearest first, 20 per page. An empty search suggests a wider distance. |
| 1 | MFEN-5 | **View a musician's profile** | Instruments, genres, availability, bio, links and distance rounded to the mile. **Email and ZIP never appear.** The **Message** button opens a conversation. |
| 2 | MFEN-6 | **Post a "looking for" listing** | Title, instrument needed, 1–5 genres, ZIP and a description of up to 1,000 characters. The owner can **edit, close and reopen** it. Closed listings drop out of search. Each listing shows its **posted date**. |
| 2 | MFEN-7 | **Browse open listings** | Filter by instrument, genre and distance. **Open listings only, nearest first.** Each result links to the full listing and the poster's profile. |
| 2 | MFEN-8 | **Message another musician** | From a profile or listing. **1–2,000 characters** (empty is rejected). **Unread count in the header** on every page load. **At most 30 messages per hour** (`429` with `Retry-After`). Messages sent from a listing record which listing they're about. |
| 2 | MFEN-9 | **Inbox and replies** | Conversations **sorted by most recent message**, with previews and unread counts. **Opening a conversation marks it read.** **Replies appear at the bottom.** |
| 3 | MFEN-10 | **Block and report a user** | A blocked user **can't message you and neither of you appears in the other's search** (musicians or listings). **Reports need a reason from a list and are saved with a timestamp**, and can block in the same step. **Unblock from Settings.** |
| 1 | MFEN-11 | Setup | Repository, schema, seed script, health check, first Render deploy. |
| 3 | MFEN-12 | CI/CD | GitHub Actions: lint, tests with a 70% coverage gate and a smoke test on every PR; deploy-and-verify on `main`. |
| 3 | MFEN-13 | Monitoring | Structured JSON logs with request ids, metrics on `/health`, a friendly 500 page, and an uptime monitor that opens outage issues. |
| 3 | MFEN-14 | Documentation | This README, [CI/CD](docs/ci-cd.md), [monitoring](docs/monitoring.md) and [debugging](docs/debugging.md) guides. |

## Screenshots

| | |
| --- | --- |
| **Search: drummers within 10 miles** ![Search](docs/screenshots/05-search-results.png) | **Another musician's profile (no email/ZIP)** ![Profile](docs/screenshots/07-musician-profile.png) |
| **Band listings near you** ![Listings](docs/screenshots/11-listings.png) | **My listings: edit, close, reopen** ![My listings](docs/screenshots/12-my-listings.png) |
| **Post a listing** ![Post a listing](docs/screenshots/13-post-listing.png) | **Inbox with unread counts** ![Inbox](docs/screenshots/14-inbox.png) |
| **A conversation started from a listing** ![Conversation](docs/screenshots/15-conversation.png) | **Report and block** ![Report](docs/screenshots/16-report-block.png) |
| **Settings: unblock** ![Settings](docs/screenshots/17-settings.png) | **Dashboard** ![Dashboard](docs/screenshots/08-dashboard.png) |
| **Profile form rejects an unknown ZIP** ![Profile form](docs/screenshots/03-profile-invalid-zip.png) | **Login locked after 5 failures** ![Locked](docs/screenshots/09-login-locked.png) |
| **Empty search suggests a wider distance** ![Empty search](docs/screenshots/06-search-empty.png) | **Phone layout (375 px)** ![Mobile](docs/screenshots/10-mobile-search.png) |

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | HTML, CSS and vanilla JavaScript (`fetch`), no build step |
| Server | Node.js 22 (`node:http`) with a small Express-style router (`src/lib/router.js`) |
| Database | SQLite through Node's built-in `node:sqlite` module |
| Passwords | `crypto.scrypt` (memory-hard, salted, constant-time compare) |
| ZIP → coordinates | Local cache of Chicago-area ZIPs + [Zippopotam.us](https://api.zippopotam.us) for everything else |
| Tests | Node's built-in test runner (`node:test`) with built-in coverage and thresholds |
| CI/CD | GitHub Actions → Render |
| Hosting | Render (free web service) |

**The app has zero npm dependencies.** Everything ships with Node.js 22: `npm install` isn't needed, there's nothing to audit or patch, and CI and Render builds take seconds. See [Architectural decisions](#architectural-decisions) for how this differs from the original plan.

## Getting started

### Prerequisites

- **Node.js 22.13 or newer** (`node --version`); the built-in `node:sqlite` module needs it. `.node-version` pins 22.16.0 for `nvm`/`fnm`.
- Git.

### Run it locally

```bash
git clone https://github.com/sekkond2004/musician-finder.git
cd musician-finder
npm start            # no npm install needed — there are no dependencies
```

Open http://localhost:3000. On first start the server creates `data/musician-finder.db`, adds the instrument and genre lists, and seeds 60 demo musicians around Chicago, about 15 band listings, and the demo account with its own listings and conversations.

### Commands

```bash
npm run dev                      # restart automatically when files change
npm test                         # all unit + integration tests (~2 s)
npm run test:coverage            # tests + coverage table; fails below 70%
npm run lint                     # syntax, focused tests, debug leftovers, whitespace
npm run smoke                    # boot the production server and check key endpoints
npm run check                    # lint + coverage + smoke — exactly what CI runs
npm run seed -- --reset          # wipe user data and re-seed
npm run seed -- --count 1000     # seed 1,000 demo musicians (performance testing)
```

### Configuration

All settings are environment variables with safe defaults (see `.env.example`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port (Render sets this automatically) |
| `NODE_ENV` | `development` | `production` turns on `Secure` cookies, HSTS and JSON logs |
| `DATABASE_PATH` | `./data/musician-finder.db` | SQLite file; `:memory:` for a throwaway DB |
| `SEED_COUNT` | `60` | Demo musicians added when the database is empty (`0` to disable) |
| `ZIP_LOOKUP_ENABLED` | `true` | `false` stops calls to Zippopotam.us (only cached ZIPs work) |
| `LOG_FORMAT` | `json` in production, else `text` | Log line format |
| `LOG_LEVEL` | `info` | Lowest level logged: `debug`, `info`, `warn`, `error` |

## Usage

1. **Sign up** at `/register` (or log in with the demo account).
2. **Set up your profile**: display name, at least one instrument with a skill level, and your ZIP. Use a Chicago ZIP such as `60614` (Lincoln Park) to be near the demo data.
3. **Find musicians** at `/search`. Filters are kept in the URL, so you can bookmark or share a search.
4. **Browse band listings** at `/listings`, or **post your own** at `/listings/new`. Manage them at `/listings/mine`.
5. **Message** someone from their profile or a listing. Conversations live at `/messages`, and the header shows how many are unread.
6. **Block or report** someone from the Safety section of their profile (or *Block or report* in a conversation). **Unblock** at `/settings`.

### REST API

All endpoints return JSON. 🔒 = needs the session cookie. Mutating requests must send `Content-Type: application/json`.

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Status, database, version, deployed commit, uptime, request metrics |
| `GET` | `/api/options` | Instruments, genres, skill levels, availability, distances, report reasons |
| `POST` | `/api/auth/register` | `{ email, password }` → account + session |
| `POST` | `/api/auth/login` | `{ email, password }` → session |
| `POST` | `/api/auth/logout` | End the session |
| `GET` | `/api/auth/me` 🔒 | Current user, whether they have a profile, **unread message count** |
| `GET` / `PUT` | `/api/profile` 🔒 | Your own profile (includes your ZIP) / create or update it |
| `GET` | `/api/musicians?instrument=&genre=&skill=&distance=&page=` 🔒 | Musician search |
| `GET` | `/api/musicians/:id` 🔒 | Another musician's public profile |
| `GET` | `/api/listings?instrument=&genre=&distance=&page=` 🔒 | Open listings near you |
| `POST` | `/api/listings` 🔒 | `{ title, instrumentId, genreIds, zip, description }` → new listing |
| `GET` | `/api/listings/mine` 🔒 | Your listings (open first) |
| `GET` / `PUT` | `/api/listings/:id` 🔒 | View a listing / edit it (owner only) |
| `POST` | `/api/listings/:id/close` · `/reopen` 🔒 | Close or reopen (owner only) |
| `POST` | `/api/messages` 🔒 | `{ recipientId, body, listingId? }` → start or continue a conversation |
| `GET` | `/api/conversations` 🔒 | Inbox, most recent first, with unread counts |
| `GET` | `/api/conversations/:id` 🔒 | Messages oldest first; marks them read |
| `POST` | `/api/conversations/:id/messages` 🔒 | `{ body }` → reply |
| `GET` | `/api/conversations/with/:userId` 🔒 | Existing conversation with someone (for Message buttons) |
| `GET` / `POST` | `/api/blocks` 🔒 | People you blocked / `{ userId }` → block |
| `DELETE` | `/api/blocks/:userId` 🔒 | Unblock |
| `POST` | `/api/reports` 🔒 | `{ userId, reason, details?, block? }` → report (and optionally block) |

Errors use one shape: `{ "error": { "code": "VALIDATION_ERROR", "message": "...", "fields": { "body": "..." } } }`. Codes: `VALIDATION_ERROR` 400, `UNAUTHENTICATED` / `INVALID_CREDENTIALS` 401, `FORBIDDEN` / `BLOCKED` 403, `NOT_FOUND` 404, `CONFLICT` / `PROFILE_REQUIRED` 409, `RATE_LIMITED` 429 (with `Retry-After`), `INTERNAL_ERROR` 500 (with a `requestId` that matches the server log).

## Architecture

```
Browser (public/*.html + public/js/*.js)
   │  fetch() JSON
   ▼
node:http server ── src/server.js        (structured logger, crash logging, graceful shutdown)
   │
   ├─ Middleware chain      src/middleware/    request id → security headers → logging + metrics →
   │                                           static files → JSON body → session → [route] → errors
   ├─ Controllers           src/controllers/   HTTP ⇄ service calls (no rules, no SQL)
   ├─ Services              src/services/      business rules: validation, sessions, lockout, distance,
   │                                           listings, messaging limits, blocking, privacy
   ├─ Repositories          src/repositories/  every SQL query (parameterized)
   ▼
SQLite (node:sqlite) ── src/db/schema.sql
```

```
src/
  app.js              Factory: repositories → services → controllers → router
  server.js           Entry point: config, DB, demo seed, logger, HTTP server, shutdown
  config.js           Environment-based settings and limits (sessions, lockout, messaging)
  controllers/        auth, profile, search, listing, message, safety, meta (health/options), pages
  services/           Auth, Profile, Search, Listing, Message, Safety, Geocoding
  repositories/       User, Session, LoginAttempt, Profile, Lookup, Listing, Message, Safety
  middleware/         Cross-cutting middleware (context, headers, logging, body, session, guards, errors)
  lib/                router, HTTP helpers, errors, validation, geo math, passwords, logger, metrics
  db/                 schema.sql, database.js, seed.js, referenceData.js
public/               Pages, CSS and browser JavaScript (the views)
scripts/              lint.js and smoke-test.js (used by CI)
tests/
  unit/               Services and helpers with in-memory fakes and a fake clock
  integration/        The whole app over real HTTP with an in-memory database
  helpers/            fakes.js (fake repositories, clock, hasher), server.js (test server + client)
docs/                 ci-cd.md, monitoring.md, debugging.md, screenshots/
.github/workflows/    ci.yml (CI/CD), uptime.yml (monitoring)
```

### Database

| Table | Main columns | Notes |
| --- | --- | --- |
| `users` | `id`, `email` (unique, case-insensitive), `password_hash` | One row per account |
| `sessions` | `token_hash`, `user_id`, `expires_at` | Only a SHA-256 hash of the cookie token is stored |
| `login_attempts` | `email`, `attempted_at` | Drives the 5-in-15-minutes lockout |
| `profiles` | `user_id`, `display_name`, `bio`, `zip`, `latitude`, `longitude`, `availability`, `links` | Coordinates stored at save time |
| `instruments`, `genres` | `id`, `name` | Seeded lists |
| `profile_instruments`, `profile_genres` | profile ↔ instrument (+ `skill_level`), profile ↔ genre | Many-to-many |
| `zip_codes` | `zip`, `latitude`, `longitude`, `place` | Cache of ZIP coordinates |
| `listings` | `owner_id`, `title`, `instrument_id`, `description`, `zip`, `latitude`, `longitude`, `status`, `created_at`, `closed_at` | Indexed on `(status, latitude, longitude)` for search |
| `listing_genres` | `listing_id`, `genre_id` | Many-to-many |
| `conversations` | `user_low`, `user_high`, `last_message_at` | One per pair (`user_low < user_high`, unique) |
| `messages` | `conversation_id`, `sender_id`, `listing_id`, `body`, `created_at`, `read_at` | `read_at IS NULL` = unread; indexed on `(sender_id, created_at)` for the hourly limit |
| `blocks` | `blocker_id`, `blocked_id`, `created_at` | One-sided to create, two-sided in effect |
| `reports` | `reporter_id`, `reported_id`, `reason`, `details`, `created_at`, `status` | `reason` is checked against the list |

### How search works

1. Coordinates are looked up **once, when a profile or listing is saved** (local cache first, then Zippopotam.us) and stored with it, so search never calls an outside API.
2. A search computes a latitude/longitude **bounding box** around the searcher and lets SQLite narrow the rows using an index, applying instrument/genre/skill filters with `EXISTS` sub-queries and excluding anyone on either side of a block.
3. The service computes the exact **Haversine** distance for each candidate, drops anything outside the radius, sorts nearest first and returns page *n* of 20.
4. Distances are **rounded to the nearest mile** before they leave the server.

With 1,000 seeded profiles a 50-mile search takes about **4 ms at the 95th percentile**, well inside the 1-second target.

### Security and privacy

- Passwords: salted `scrypt` (N=16384), constant-time comparison.
- Sessions: 256-bit random tokens; only their SHA-256 hash is stored; `HttpOnly`, `SameSite=Lax`, `Secure` in production; 7-day expiry; expired sessions purged hourly.
- Abuse limits: login lockout (5/15 min), **30 messages per hour**, 20 reports per day, all returning `429` with `Retry-After`.
- Authorization: only owners can edit or close listings (403). Other people's conversations, and profiles or listings of someone who blocked you, return **404** so nothing leaks.
- CSRF: `SameSite=Lax` cookies, and mutating API calls must be `application/json`.
- Every SQL statement is parameterized; every input is validated on the server.
- Headers: Content-Security-Policy (`script-src 'self'`), `X-Frame-Options: DENY`, `nosniff`, HSTS in production. All user content is escaped before it's rendered.
- Privacy: ZIP codes only (never addresses); responses to other users never include email, ZIP or coordinates; blocking is silent (the blocked user isn't told).

### Architectural decisions

The planning document called for Express, PostgreSQL, bcrypt, Jest, ESLint, pino and UptimeRobot. I built the same layered design on **Node's built-in modules** instead:

| Planned | Built | Why |
| --- | --- | --- |
| PostgreSQL | **SQLite (`node:sqlite`)** | Render's free PostgreSQL databases expire after 30 days, which would break the app during grading, and SQLite needs no separate service. The schema is plain SQL that maps 1:1 to PostgreSQL, and all SQL sits in `src/repositories/`, so a move only touches that layer and `src/db/`. |
| Express | **`src/lib/router.js`** (~100 lines) | Implements the parts of Express this app uses: `use`, `get/post/put/delete`, route params, async error forwarding. |
| bcrypt | **scrypt** | Both are slow, salted password hashes; scrypt is built in, so there's no native module to compile. |
| Jest | **`node:test`** | Same `describe`/`it` style, with built-in coverage and coverage thresholds. |
| ESLint | **`scripts/lint.js`** | Catches what matters for this codebase (syntax, `.only`, `debugger`, stray `console.log`, whitespace) with no dependencies. |
| pino | **`src/lib/logger.js`** | Same structured JSON log lines in ~40 lines. |
| UptimeRobot | **Scheduled GitHub Actions workflow** | Monitoring is versioned with the code, and outages become GitHub issues. |
| WebSockets for chat | **Polling every 15–20 s** | Render's free tier sleeps and restarts; polling is simple and good enough for messages between bandmates. |

## Design patterns

The codebase uses five design patterns. Each one solves a specific problem in this app:

### 1. MVC (Model–View–Controller)

**Where:** `public/` (views), `src/controllers/` (controllers), `src/services/` + `src/repositories/` (model).

**Why:** The pages are static HTML whose JavaScript renders JSON, and controllers only translate HTTP into service calls. So the same API can later serve a React or mobile frontend with no backend changes, and a page redesign never touches a SQL query. Controllers contain no business rules: `messageController.js` is about 40 lines because the 30-per-hour limit, blocking checks and read receipts all live in `MessageService`.

### 2. Repository

**Where:** `src/repositories/*` (eight repositories, one per aggregate).

**Why:** Every SQL statement lives in one layer, parameterized. Services depend only on the repository's methods, which brings three benefits. **Unit tests** pass in-memory fakes with the same methods (`tests/helpers/fakes.js`), so business rules are tested in milliseconds without a database. **The planned PostgreSQL move** only changes this layer. **Performance work stays local:** batching genres for a results page to avoid N+1 queries happens in `findGenresFor()`, and services never know.

### 3. Factory + Dependency Injection

**Where:** `createApp()` in `src/app.js`; every service constructor.

**Why:** The whole object graph (database → repositories → services → controllers → router) is built in one place, and every service receives its collaborators instead of creating them. Tests call `createApp()` with an in-memory database, a fast hasher, a fake `fetch` for the ZIP API, a **fake clock** (so the 30-messages-per-hour limit and 15-minute login lockout are tested instantly) and a capturing logger. Production calls the same function with the real ones. It also makes the cross-cutting blocking rule simple: `SafetyService` is created first and injected into search, profile, listing and message services.

### 4. Chain of Responsibility

**Where:** `src/lib/router.js` + `src/middleware/`.

**Why:** Each request passes through an ordered chain of `(req, res, next)` handlers: request id → security headers → logging and metrics → static files → JSON body → session → auth guard → route → error handler. Each link does one job and either responds or passes the request on, so cross-cutting concerns are added without touching any route. Monitoring (MFEN-13) was added this way: one link records metrics and logs, another turns errors into JSON or the 500 page. Any thrown or rejected error skips straight to the single error handler.

### 5. Null Object

**Where:** `NO_BLOCKS` in `src/services/safetyService.js`.

**Why:** Search, profile, listing and message services all ask "who is hidden from this viewer?" and "is there a block between these two?". Instead of sprinkling `if (this.safety)` checks through four services, each defaults to `NO_BLOCKS`, an object with the same methods that hides nobody and blocks nothing. Services and their existing unit tests work unchanged when blocking isn't relevant, and production injects the real `SafetyService`.

## Testing

```bash
npm test               # 167 tests in 34 suites, ~2 seconds
npm run test:coverage  # with per-file coverage; fails below 70%
```

**Coverage:** **93% of lines, 95% of branches and 97% of functions** across `src/`. Every service is at 99–100% line coverage. CI fails if line, branch or function coverage drops below 70%. The lowest file is `src/db/seed.js`, whose demo-data generator runs when the server starts (the smoke test exercises it) rather than in unit tests.

### Strategy

| Level | Where | What it proves |
| --- | --- | --- |
| **Unit** | `tests/unit/` (10 files) | Every business rule in isolation, with fake repositories, a fake clock and a fake `fetch`. Examples: duplicate emails, the 5-failure lockout and its expiry, profile and listing validation, distance filtering and sorting, closed listings leaving search, the **30-messages-per-rolling-hour limit and when it reopens**, read receipts only marking the other person's messages, blocks hiding both sides in every service, report validation and the daily report limit, the logger and metrics. |
| **Integration** | `tests/integration/` (4 files) | The real app over HTTP with an in-memory SQLite database: the full Sprint 1 flow (register → profile → search → view → logout → login → lockout); listings (post → search → edit → close/hidden → reopen); messaging (send → unread count → open/read → reply → inbox order → listing context → rate limit); safety (report → block → hidden from search and listings, messages refused → settings → unblock). |
| **Error handling** | Both levels | Invalid input returns `400` with field errors and **saves nothing**; malformed JSON → `400 BAD_JSON`; wrong content type → `415`; no session → `401`; not the owner → `403`; blocked → `403 BLOCKED`; someone else's conversation → `404`; limits → `429` with `Retry-After`; a deliberately broken database → generic `500` with a request id, logged with its stack, recorded in `/health`, and an HTML error page for page requests. Responses are checked never to leak emails, ZIPs, SQL or stack traces. |
| **Smoke** | `scripts/smoke-test.js` | Boots `src/server.js` exactly like Render (file database, demo seed, production mode) and checks health, pages, redirects, 404s, demo login and search. CI runs it on every PR and again against the live site after each deploy. |

Every test is named after the rule it checks, so a failure reads like a broken requirement, e.g. *"✖ a blocked user can't message the blocker (or vice versa), and the thread says why"*. Node prints the failing assertion with an `actual`/`expected` diff.

**Debugging:** [docs/debugging.md](docs/debugging.md) explains how to reproduce bugs with tests, trace a request through the layers, read status codes, find a log line by request id, inspect the SQLite database, step through code with the inspector, and fix CI failures.

## CI/CD pipeline

GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)). Full details are in [docs/ci-cd.md](docs/ci-cd.md).

```
pull request ──► lint ─► tests + 70% coverage gate ─► smoke test      (Node 22.16.0 and 24.x)
merge to main ──► same checks ─► deploy to Render ─► wait for /health to report this commit ─► smoke test live site
```

- **Every pull request** must pass lint, all tests (with coverage ≥ 70%) and a smoke test of the real server on two Node versions before it can be merged.
- **Every merge to `main`** runs the same checks, triggers the Render deploy (via a deploy-hook secret, or Render's auto-deploy), then **polls `/health` until it reports the exact commit that passed CI** and smoke-tests the live site. A green run means that commit is live and working, not just that a deploy was requested.
- **Why it matters:** the Sprint 3 scenario (pushing an untested feature to `main` and crashing the live app) is now blocked twice. Red PRs can't merge, and deploys only happen after the checks pass on `main`. Reviewers get feedback in about a minute, coverage can't quietly drop, and `npm run check` runs the same steps locally.

## Deployment and monitoring

The app runs on **Render** as a free Node web service, configured by [`render.yaml`](render.yaml): build command `npm test`, start command `npm start`, health check `/health`, `NODE_ENV=production`, `NODE_VERSION=22.16.0`.

**Monitoring** ([docs/monitoring.md](docs/monitoring.md)):

- **`/health`** reports database status, version, deployed commit, uptime and live metrics: requests by status class, 5xx error rate, p50/p95/p99 latency, memory, and the **last server error** with its request id. It returns `503` if the database is down.
- **Structured logs**: one JSON line per request (method, path, status, duration, request id, user id). Requests over 1 s are logged as warnings. Unexpected errors are logged with stack, path and user. Every response has an `X-Request-Id` header to match against the logs.
- **Friendly errors**: users get a plain message (API) or a *"Something went wrong on our side"* page with a reference id, never a stack trace.
- **Uptime monitor** ([`.github/workflows/uptime.yml`](.github/workflows/uptime.yml)): checks the live `/health` every 30 minutes. On failure it opens an `outage` issue and emails the owner; when the site recovers it closes the issue.

To deploy your own copy: fork the repo, then in Render choose **New → Blueprint**, pick the repo and accept the settings from `render.yaml`. For deploys gated by CI, see [docs/ci-cd.md](docs/ci-cd.md#render-deploy-hook-recommended).

## Git workflow

- `main` always holds working, deployable code, and every merge to it is deployed automatically.
- Each user story or task is built on its own branch named after its Jira key, e.g. `feature/MFEN-8-9-messaging`, `chore/MFEN-12-ci-cd`.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `test:`, `docs:`, `ci:`, `chore:`).
- Each branch is merged through a pull request (template in `.github/pull_request_template.md`) that lists the changes, the Jira stories, implementation variations and how it was tested, and the PR must be green in CI.

| PR | Branch | Jira |
| --- | --- | --- |
| #1–#8 | Sprint 1 setup, auth, profiles, search, profile view, tests, docs | MFEN-1–5, 11 |
| #9 | `chore/MFEN-12-ci-cd` | MFEN-12 |
| #10 | `feature/MFEN-6-7-band-listings` | MFEN-6, MFEN-7 |
| #11 | `feature/MFEN-8-9-messaging` | MFEN-8, MFEN-9 |
| #12 | `feature/MFEN-10-block-report` | MFEN-10 |
| #13 | `feature/MFEN-13-monitoring` | MFEN-13 |
| #14 | `docs/MFEN-14-final-documentation` | MFEN-14 |

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `Error: No such built-in module: node:sqlite` | Your Node is too old. Install Node **22.13+** (`nvm install 22`) and check `node --version`. |
| `ExperimentalWarning: SQLite is an experimental feature` | Harmless. The npm scripts hide it; you only see it when running `node` directly. |
| `EADDRINUSE: address already in use :::3000` | Another process is on port 3000. Stop it, or run `PORT=3001 npm start` (PowerShell: `$env:PORT=3001; npm start`). |
| "We couldn't find that ZIP code" for a real ZIP | The ZIP isn't cached and the Zippopotam.us lookup failed or is disabled. Check your connection and `ZIP_LOOKUP_ENABLED`, or use a Chicago ZIP such as `60614`. |
| "We couldn't check that ZIP code right now" | Zippopotam.us didn't answer in 5 seconds. Try again in a minute. |
| Search, listings or messages say to set up your profile first | Distances are measured from your profile's ZIP and messages show your name, so save a profile first. |
| No musicians or listings show up | The demo data is around Chicago; use a nearby ZIP or widen the distance to 50 miles. Also check **Settings**: people on either side of a block are hidden. |
| "You can't message this musician" | One of you has blocked the other. Unblock in **Settings** if it was you. |
| "You've sent 30 messages in the last hour" | The hourly message limit. The error says when you can send again. |
| "Too many failed attempts" | Login is locked for 15 minutes after 5 wrong passwords. Wait, or locally run `npm run seed -- --reset`. |
| The unread badge doesn't update | It refreshes on every page load and when you open a conversation; the inbox and thread poll every 15–20 seconds. |
| I want a fresh local database / a new column is missing | Stop the server and delete the `data/` folder (or `npm run seed -- --reset`). |
| A PR's CI check is red | Open the run in **Actions**; the failing step shows which of `npm run lint`, `npm run test:coverage` or `npm run smoke` to run locally. See [docs/ci-cd.md](docs/ci-cd.md#when-the-pipeline-fails). |
| A user reports an error | Ask for the reference on the error page (or the `requestId` in the API response) and search Render's logs for it. See [docs/debugging.md](docs/debugging.md#3-read-the-logs). |
| The live site takes a long time to load | The free Render instance sleeps after 15 minutes idle; the first request wakes it (up to ~1 minute). |
| Accounts or messages I created on the live site disappeared | See the first known limitation below. |

## Known limitations

- **Live data resets on each deploy or restart.** Render's free tier has no persistent disk, so the SQLite file is rebuilt with fresh demo data whenever the service restarts. Moving to a hosted PostgreSQL database (only the repository layer changes) is the first planned improvement.
- **Messages update by polling** (every 15–20 seconds), not in real time.
- **Reports are stored but there's no moderator screen yet**; they can be reviewed in the database (`SELECT * FROM reports`).
- **Skill-level filter matches exactly.** Searching for "advanced" doesn't include "professional" players.
- **No password reset or email verification**, and the login lockout is per email address rather than per IP.
- **US ZIP codes only**, and the demo data is around Chicago.

## Future improvements

- **PostgreSQL** for persistent data (Render paid tier or Neon), using the existing repository layer.
- **Admin moderation screen** for reports, with the ability to suspend accounts.
- **Real-time chat** over WebSockets or server-sent events, plus email notifications for unread messages.
- **Password reset and email verification.**
- **"Advanced and above"** skill filtering and saved searches with alerts.
- **React frontend** on the same API, audio clip uploads, and weekly bandmate match suggestions.

---

Built by Ekko Nguyen for the final project (Sprints 1–3).
