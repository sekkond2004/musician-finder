# CI/CD pipeline

Musician Finder uses **GitHub Actions** for continuous integration and continuous deployment. The workflow lives in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml).

```
 feature branch ──► pull request ──► CI: lint ─► tests + coverage gate ─► smoke test   (Node 22 and 24)
                                          │
                                   all green? merge
                                          ▼
                 push to main ──► CI (same checks) ──► Deploy job:
                                                         1. trigger Render deploy
                                                         2. wait until /health reports this commit
                                                         3. smoke test the live site
```

## Stages

| Stage | Command | Fails when |
| --- | --- | --- |
| **Lint** | `npm run lint` ([`scripts/lint.js`](../scripts/lint.js)) | A file doesn't parse, a test is left as `.only`, a `debugger` or `console.log` is left in server code, or there's trailing whitespace / tab indentation. |
| **Tests + coverage gate** | `npm run test:ci` | Any unit or integration test fails, **or line, branch or function coverage of `src/` drops below 70%** (Node's `--test-coverage-*` thresholds). The lcov report is uploaded as a build artifact. |
| **Smoke test** | `npm run smoke` ([`scripts/smoke-test.js`](../scripts/smoke-test.js)) | The real server fails to start from `src/server.js` with a fresh database file, or `/health`, the home page, CSS, auth redirects, 404 handling, demo login or search don't respond as expected. |
| **Deploy** (main only) | Render deploy hook + `/health` polling | Render doesn't report the new commit as live and healthy within ~15 minutes, or the smoke test fails against the live URL. |

The test job runs on a **matrix of Node 22.16.0** (what Render runs, pinned in `.node-version`) **and Node 24.x**, so an upcoming Node upgrade can't surprise production.

Because the app has **no npm dependencies**, there's no `npm ci` step and nothing to cache. A full run takes about a minute.

### Why the deploy job checks `/health`

`/health` returns `version` and `commit` (Render sets `RENDER_GIT_COMMIT` on every deploy). The deploy job polls it until `commit` equals the SHA that just passed CI. A green deploy job therefore means *this exact commit is serving traffic and passing a smoke test*, not just "a deploy was requested".

## Configuration

### Branch protection (GitHub → Settings → Branches → `main`)

Require the status checks **Lint, test & smoke (Node 22.16.0)** and **Lint, test & smoke (Node 24.x)** to pass before merging. Then broken code can't reach `main`, and therefore can't reach production.

### Render deploy hook (recommended)

By default Render auto-deploys every push to `main`, and its build command (`npm test`) means a failing test also blocks a deploy there. To make **GitHub Actions the only path to production**:

1. Render dashboard → *musician-finder* → **Settings → Build & Deploy → Deploy Hook** → copy the URL.
2. In the same section set **Auto-Deploy** to **Off** (or **After CI Checks Pass**).
3. GitHub → repo **Settings → Secrets and variables → Actions → New repository secret**: name `RENDER_DEPLOY_HOOK_URL`, value = the hook URL.

Without the secret, the deploy job logs a notice, lets Render's auto-deploy build the commit, and still waits for it to go live and smoke-tests it.

## How this improves the workflow

- **Broken code doesn't ship.** The scenario that motivated Sprint 3 — pushing an untested feature to `main` and crashing the live app — is blocked twice: PRs can't merge with red checks, and the deploy only happens after the checks pass on `main`.
- **Fast feedback on every PR.** Reviewers see lint, tests, coverage and a real server boot before reading a line of code.
- **Coverage can't quietly erode.** The 70% gate fails the build instead of relying on someone to read a report.
- **Deploys are verified, not assumed.** The pipeline confirms the new commit is live and working, and the run links straight to the production URL (GitHub *Environments → production*).
- **Repeatable.** Every step is an `npm run` script, so a developer can run exactly what CI runs with `npm run check`.

## Running the pipeline locally

```bash
npm run check      # lint + tests with coverage gate + smoke test
SMOKE_URL=https://musician-finder.onrender.com npm run smoke   # smoke-test the live site
```

## When the pipeline fails

| Red step | Where to look | Usual fix |
| --- | --- | --- |
| Lint | The step log lists `file:line: problem` | Fix the listed lines; run `npm run lint` locally. |
| Tests | The failing test name and assertion diff in the log | Run `node --test tests/path/to/file.test.js` locally; see the [debugging guide](debugging.md). |
| Coverage gate | `# all files` row at the end of the log | Add tests for the new code (the per-file table shows uncovered lines). |
| Smoke test | `Smoke test FAILED: ...` plus the server's own log lines above it | Usually a crash on boot. Run `npm run smoke` locally to reproduce. |
| Deploy / wait | Render dashboard → **Events** and **Logs** | A build failure on Render, or the free instance took too long to wake — re-run the job. |
