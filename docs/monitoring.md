# Monitoring and error logging

Musician Finder's production monitoring has four parts, none of which needs an outside service.

| Part | Where | What it gives you |
| --- | --- | --- |
| **Health endpoint** | `GET /health` ([`metaController.js`](../src/controllers/metaController.js)) | Database status, version, deployed commit, uptime and live request metrics. |
| **Request metrics** | [`src/lib/metrics.js`](../src/lib/metrics.js) | Request count, responses by status class, 5xx error rate, p50/p95/p99 latency, memory, and the last server error with its request id. |
| **Structured logs** | [`src/lib/logger.js`](../src/lib/logger.js) + [`middleware`](../src/middleware/index.js) | One JSON line per request and per error, each tagged with a `requestId`. |
| **Uptime monitor** | [`.github/workflows/uptime.yml`](../.github/workflows/uptime.yml) | Checks the live `/health` every 30 minutes; opens an `outage` issue (and emails the owner) when it fails, and closes the issue when the site recovers. |

## `/health`

```bash
curl -s https://musician-finder.onrender.com/health | jq
```

```json
{
  "status": "ok",
  "database": "ok",
  "version": "1.0.0",
  "commit": "70ba8f1…",
  "uptimeSeconds": 5321,
  "metrics": {
    "requests": 1840,
    "byStatus": { "2xx": 1712, "3xx": 61, "4xx": 67, "5xx": 0 },
    "errorRatePercent": 0,
    "latencyMs": { "p50": 1.2, "p95": 6.8, "p99": 21.4 },
    "lastError": null,
    "memoryMb": 58
  }
}
```

- `status` is `degraded` and the HTTP status is **503** if the database can't answer `SELECT 1`. Render's health check (`healthCheckPath: /health`) then stops routing traffic to that instance.
- `commit` is what the CD job waits for after a deploy (see [CI/CD](ci-cd.md)).
- `metrics` resets on every restart or deploy, and latency percentiles cover the last 1,000 requests. Requests to `/health` itself are counted but not logged.

## Logs

In production (`NODE_ENV=production`) every line is JSON:

```json
{"time":"2026-12-07T00:14:30.112Z","level":"info","msg":"GET /api/musicians 200 4.1ms","requestId":"9b2e…","method":"GET","path":"/api/musicians","status":200,"ms":4.1,"userId":12}
{"time":"2026-12-07T00:15:02.874Z","level":"error","msg":"Unhandled error id=4c1a… PUT /api/profile: no such table: profile_genres","requestId":"4c1a…","method":"PUT","path":"/api/profile","userId":12,"stack":"Error: no such table…"}
```

| Level | When |
| --- | --- |
| `info` | Every request (method, path, status, duration, user id) and server start-up. |
| `warn` | **Slow requests** (over 1 second, the NFR1 target). |
| `error` | Unexpected errors: message, stack, request id and user. Also unhandled promise rejections and uncaught exceptions, which shut the process down so Render restarts it. |

Set `LOG_FORMAT=text` for readable local logs (the default outside production) and `LOG_LEVEL=warn` to see only problems.

**Find the log line for an error a user reports:** every response has an `X-Request-Id` header. A 500 from the API includes `requestId` in its JSON body, and the 500 page shows it as a reference. Search Render's logs for that id.

## What users see when something breaks

- **API calls** get `{"error":{"code":"INTERNAL_ERROR","message":"Something went wrong on our side. Please try again.","requestId":"…"}}`. They never see a stack trace or SQL.
- **Pages** get a friendly *"Something went wrong on our side"* page ([`public/500.html`](../public/500.html)) with the reference id.
- Expected problems (validation, auth, not found, rate limits) use the normal error shape with a 4xx status and are not logged as errors.

## Runbook: the uptime workflow opened an `outage` issue

1. Open the failing run linked in the issue to see the HTTP status and response.
2. Render dashboard → *musician-finder* → **Events**: is a deploy failing or stuck? → **Logs**: filter `"level":"error"`.
3. `curl -i https://musician-finder.onrender.com/health`
   - **503 / `database: error`**: the SQLite file couldn't be opened. Redeploy (Render → *Manual Deploy*).
   - **Timeout**: the free instance may still be waking; run the workflow again (*Actions → Uptime → Run workflow*).
   - **5xx with JSON**: search the logs for the `requestId`.
4. Fix forward with a PR (CI must pass) or roll back in Render (*Events → Rollback*).
5. The next healthy check closes the issue automatically.
