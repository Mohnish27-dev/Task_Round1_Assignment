# Zelosify backend: contract hiring

Express, Prisma and PostgreSQL, with Keycloak for identity and S3 for files. For installation, follow the [repository setup](../README.md#local-setup). Run the commands below from `Server`.

## How a recommendation is made

```
Vendor upload -> profile rows and file contents committed together (PENDING)
                    |                        |
                    |          File transfer (src/services/fileTransfer.ts) copies each file to S3
                    |
Recommendation queue (src/services/recommendationQueue.ts)   lease, deadline, retry, persist
  -> Agent orchestrator (src/recommendation/index.ts)        state, tool dispatch, decision policy
       -> LLM core (groq.ts)                                 tool calling, plan validation, retry
       -> Tools: parse_resume, normalize_skills, extract_features (resume.ts, pdf.ts, pptx.ts)
                 match, score (scoring.ts)                   deterministic
                 explain                                     the model's reason and confidence
```

- **The model chooses the tools.** It sees the opening's requirements and that a file exists. It can request one tool or a whole chain per turn. The server rejects plans with unknown, repeated or missing dependencies and asks once for a corrected plan.
- **Tools run on private state.** The model never supplies file keys, features or score inputs, so it cannot alter them. The orchestrator passes the validated feature vector to `match`, and the match components to `score`. The model sees each result and writes its explanation from it.
- **Resume text never reaches the model.** Parsing reduces a file to years, a city and terms from a fixed vocabulary plus the opening's required skills. Lines addressed to an evaluator are dropped first. Names, contact details and free text stay on the server.
- **Scoring is code.** `0.5 * skills + 0.3 * experience + 0.2 * location`. From 0.75 a profile is recommended, from 0.5 borderline, and below that not recommended. Results are rounded to 12 decimals first, so binary rounding cannot move a score across a threshold.
- **Each write is complete or absent.** The score, reason, confidence, latency, token usage and tool trace are saved in one update, and only by the worker that holds the lease.

### Failures and retries

An upload does not wait for S3. The files are committed to PostgreSQL with their profiles, copied to S3 in the background, and then removed from the database. If S3 is slow or unavailable, the copy is repeated every 30 seconds, and previews and recommendations read the database copy until it succeeds.

Each attempt has 1500 ms for parsing, the Groq calls and scoring. The time starts once the file is loaded. A new submission loads from the database in milliseconds, and a re-run loads from S3. The log reports the load time separately as `profile.loaded`. Provider or storage outages, timeouts and malformed replies return the profile to the queue with a growing delay. After six attempts, or at once for an unreadable file or a rejected API key, the profile is marked `FAILED` and managers are asked to review it manually. A rate limit is different, because it applies to the whole account. The queue pauses for at least `Retry-After` (up to an hour), doubles the pause if limits continue, and restarts with one profile at a time. This does not use up an attempt. After twelve pauses without progress, each further profile that hits the limit is marked `FAILED`. If a re-run fails, the earlier recommendation stays unchanged. `recommendationLatencyMs` is the duration of the final attempt and excludes queue time.

```sh
npm run recommend:retry -- 42         # one failed or completed profile
npm run recommend:retry -- --failed   # every failed profile, for example after an outage
```

A PDF may have up to 32 pages and a presentation up to 64 slides. Previews of files already in S3 depend on the connection to the bucket, so a large file may take a few seconds to open.

Each profile needs at least two Groq calls, so check the per-minute and per-day limits of your plan before a large batch. `RECOMMENDATION_CONCURRENCY` (default 4) sets how many profiles run at once.

## API

All routes need the session cookie or a bearer token. They are also available under `/api/v1`.

| Method and path | Role | Notes |
|---|---|---|
| GET `/api/vendor/openings` | IT_VENDOR | `page`, `limit`, `search`. Open roles in the tenant |
| GET `/api/vendor/openings/:id` | IT_VENDOR | Details and the caller's own uploads |
| POST `/api/vendor/openings/:id/profiles/presign` | IT_VENDOR | Signed upload ticket, valid for 5 minutes |
| POST `/api/vendor/openings/:id/profiles/upload` | IT_VENDOR | Multipart `ticket` and `files`, up to 5 files of 5 MiB |
| DELETE `/api/vendor/profiles/:id` | IT_VENDOR | Soft delete before a decision |
| GET `/api/hiring-manager/openings` | HIRING_MANAGER | Own openings only |
| GET `/api/hiring-manager/openings/:id/profiles` | HIRING_MANAGER | Badge, score, confidence, reason and latency |
| POST `/api/hiring-manager/profiles/:id/shortlist` or `/reject` | HIRING_MANAGER | Final. A second decision returns 409 |
| GET `/api/{vendor,hiring-manager}/profiles/:id/preview` | Either | PDF bytes, or slide text with `format=text` |

"Presign" returns a ticket for this API rather than an S3 URL, because the brief rules out direct S3 access from the frontend. The ticket is bound to the vendor, tenant, opening and exact file list, and works once. Objects are stored as `<tenantId>/<openingId>/<timestamp>_<id>_<index>_<filename>`.

Every query is filtered by tenant, and by hiring manager or uploader. Records outside that scope return 404. The existing middleware checks the token and its role. The hiring routes then read role and tenant from the database on each request, so a change applies at once.

### Known risks in the existing sign-in code

This code was left as provided. Address these points before any public deployment:

- `POST /api/v1/auth/register` lets any caller choose their own role and tenant.
- Accounts named `user` plus digits, such as `user1`, skip the one-time code.
- The locked versions of some packages, including Next.js, have published security fixes. Run `npm audit` in both projects.

## Tests

| Command | Covers | Needs |
|---|---|---|
| `npm test -- --run` | Scoring boundaries, parsing, agent plans, injection, RBAC, tenant scope, upload rules, 100 in-memory profiles | Nothing |
| `npm run test:integration` | Register, login, upload, recommend, decide, isolation, retries and lease recovery | Services below |
| `npm run test:load` | The above, then 100 profiles through HTTP, S3, PostgreSQL and the queue with a P95 check | Services below |
| `npm run test:quota` | The above, then five profiles against a provider with a slowly refilled quota | Services below |

All of these replace Groq with a local stand-in. The last three need PostgreSQL and Keycloak from Compose, and an S3-compatible service on this computer: set `S3_ENDPOINT` to it. They refuse to run against a remote service, so they never touch the AWS bucket. Each run creates its own database schema, Keycloak users and files, and removes them afterwards.

Add `-- --serve` to `test:integration` to keep the API running on port 5000 with simulated recommendations. It prints two test accounts. Press Enter to stop and clean up.

To measure the real provider with synthetic resumes, set `GROQ_API_KEY` in the shell and run one of these. They use provider quota. The second makes at least 200 calls and needs a plan that allows them within a few minutes.

```sh
RUN_LIVE_GROQ=1 npm test -- --run tests/recommendation/performance.test.ts        # one profile
RUN_LIVE_GROQ_PERF=1 npm test -- --run tests/recommendation/performance.test.ts   # 100 profiles
```

In PowerShell, set variables first, for example `$env:RUN_LIVE_GROQ = "1"`.

## Logs

The hiring and recommendation code writes one JSON object per line. `profile.stored` and `profile.store.deferred` report the copies to S3. `recommendation.*` events share a `runId` and `profileId`, and cover the start time, each tool's duration, token usage, the final score and errors. They contain no resume content, file names or credentials.
