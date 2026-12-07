# Debugging guide

How to find and fix problems in Musician Finder, from a failing test to an error on the live site.

## 1. Reproduce it with a test first

Most bugs are easiest to pin down with a failing test, which then stays as a regression test.

```bash
npm test                                                     # everything (~2 s)
node --test tests/unit/messageService.test.js                # one file
node --test --test-name-pattern="30 messages" tests/         # tests whose name matches
node --test --watch tests/unit/listingService.test.js        # re-run on save
```

- **Business rule wrong?** (validation, limits, sorting, blocking) → write a **unit test** against the service in `tests/unit/`. Services take fake repositories and a `FakeClock` from `tests/helpers/fakes.js`, so a test can, for example, send 30 messages and then move the clock forward an hour without waiting.
- **Wrong HTTP status, cookie, header or SQL?** → write an **integration test** in `tests/integration/`. `startTestServer()` from `tests/helpers/server.js` boots the real app on an in-memory database; `t.musician(email)` gives you a signed-in user with a profile.

When a test fails, Node prints an `actual` / `expected` diff and the line of the failing `assert`. Read the test name first — every test is named after the rule it checks (e.g. *"a blocked user can't message the blocker"*).

## 2. Trace a request through the layers

Every request goes through the same path, so you can narrow down where it breaks:

```
browser (public/js/*.js) ──fetch──▶ middleware ──▶ controller ──▶ service ──▶ repository ──▶ SQLite
   DevTools → Network          src/middleware   src/controllers  src/services  src/repositories
```

| Symptom | Most likely layer | Where to look |
| --- | --- | --- |
| Page loads but shows nothing / a spinner | Browser JS | DevTools → **Console** for errors, **Network** for the failing `/api/...` call |
| `400 VALIDATION_ERROR` with `fields` | Service validation | The `validate()`/`parseFilters()` method of the service named in the route |
| `401 UNAUTHENTICATED` | Session cookie | Is the `mf_session` cookie sent? (DevTools → Application → Cookies). Logged out or expired after 7 days. |
| `403 FORBIDDEN` / `403 BLOCKED` | Ownership or blocking rule | `requireOwned()` in `listingService.js`; `assertCanMessage()` in `messageService.js` |
| `404` on something that exists | Privacy rule | Blocked users and other people's conversations deliberately return 404 |
| `409 PROFILE_REQUIRED` | Profile missing | Search, listings and messaging need a saved profile |
| `415 UNSUPPORTED_MEDIA_TYPE` | Request format | Mutating API calls must send `Content-Type: application/json` (CSRF protection) |
| `429 RATE_LIMITED` | Limits | Login lockout (5 in 15 min), messages (30/hour), reports (20/day). `Retry-After` says how long. |
| `500 INTERNAL_ERROR` | Bug | Find the log line by `requestId` (below) |

## 3. Read the logs

Every response carries an `X-Request-Id` header, and every log line includes the same id.

**Locally**, logs are readable text:

```
[info] 2026-12-07T00:14:30.112Z GET /api/musicians 200 4.1ms requestId=9b2e… userId=12
[error] 2026-12-07T00:15:02.874Z Unhandled error id=4c1a… PUT /api/profile: no such table: profile_genres stack="Error: …"
```

```bash
LOG_LEVEL=warn npm run dev     # only slow requests and errors
LOG_FORMAT=json npm start      # production format
```

**In production** (Render → *musician-finder* → **Logs**), lines are JSON. Search for:

- the `requestId` from the user's error message or the 500 page's reference,
- `"level":"error"` for all unexpected errors (each includes `stack`, `path` and `userId`),
- `Slow request` for anything over 1 second.

`/health` also shows the **last error** and the current error rate: `curl -s https://musician-finder.onrender.com/health | jq .metrics`.

## 4. Inspect the database

The local database is a single SQLite file.

```bash
sqlite3 data/musician-finder.db
.tables
SELECT id, email FROM users LIMIT 5;
SELECT * FROM blocks;                                   -- who blocked whom
SELECT conversation_id, sender_id, body, read_at FROM messages ORDER BY id DESC LIMIT 10;
SELECT id, title, status FROM listings WHERE owner_id = 1;
```

No `sqlite3` installed? Use Node:

```bash
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('data/musician-finder.db');console.table(db.prepare('SELECT id,title,status FROM listings LIMIT 10').all())"
```

Start over at any time: stop the server and delete `data/`, or run `npm run seed -- --reset`.

## 5. Step through code

```bash
node --inspect src/server.js                                  # then open chrome://inspect
node --inspect-brk --test tests/unit/searchService.test.js    # pause at the first line of a test
```

Set breakpoints in Chrome DevTools (or VS Code's *JavaScript Debug Terminal*) on the service method you are investigating. `debugger;` statements work too, but `npm run lint` rejects them so they can't be committed by accident.

## 6. Debug a CI failure

Open the failing run (GitHub → **Actions**). The red step tells you which check failed:

| Step | Reproduce locally with |
| --- | --- |
| Lint | `npm run lint` |
| Tests / coverage gate | `npm run test:coverage` (the `# all files` row must stay ≥ 70%) |
| Smoke test | `npm run smoke` |
| Deploy → wait for commit | Render dashboard → **Events** for a failed build; re-run the job if the free instance was slow to wake |

The matrix runs Node 22.16.0 and 24.x. If only one fails, run that version locally (`nvm use 24`).

## Common issues and fixes

| Problem | Cause | Fix |
| --- | --- | --- |
| `No such built-in module: node:sqlite` | Node older than 22.13 | `nvm install 22` and check `node --version` |
| A test passes alone but fails in the full run | Tests sharing state in one `describe` | Integration suites share one server per file; use a fresh `t.musician()` for each scenario that changes state |
| Rate-limit test is slow or flaky | Waiting on the real clock | Pass a `FakeClock` and call `clock.advance(ms)` |
| A new column isn't there locally | `CREATE TABLE IF NOT EXISTS` doesn't alter existing tables | Delete `data/` (local data is demo data) |
| Changed CSS or JS doesn't show | Browser cache (static files are cached for 5 minutes) | Hard refresh (Ctrl/Cmd + Shift + R) |
| Search or listings are empty | Your ZIP is far from the Chicago demo data, or a block hides people | Use a Chicago ZIP such as `60614`; check Settings for blocks |
| "Too many failed attempts" while testing | Login lockout | Wait 15 minutes or `npm run seed -- --reset` |
