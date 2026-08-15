# Encodr - Fullstack Take-Home

Encodr is a small media transcoding dashboard built with Next.js App Router, React, TypeScript,
TanStack Query, React Hook Form, Zod, and Server-Sent Events.

A demo user can sign in, create an encode job from a media URL, start a transcode run, watch live
progress, and see generated renditions when the run completes.

## Quick Start

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Demo login:

```text
Email: demo@encodr.dev
Password: password123
```

Requires Node 20+.

## Scripts

```bash
npm run dev        # Start the local Next.js dev server
npm run test:run   # Run Vitest tests once
npm run typecheck  # Run TypeScript without emitting files
npm run build      # Build the production app
```

## Implemented Features

- Mock login with short-lived access tokens and longer-lived refresh tokens.
- Auth-guarded jobs and runs API routes.
- Shared Zod schemas for client and server validation.
- Job list and create-job form with server field-error mapping.
- Encode run state machine with live progress across QUEUED, DOWNLOADING, PROBING, TRANSCODING,
  PACKAGING, COMPLETED, and FAILED.
- SSE progress stream for run detail pages.
- Job detail workflow with start, retry, live log, progress bar, failure state, and completed results.
- Client API wrapper that attaches access tokens, silently refreshes on one 401, and retries once.
- Meaningful unit and component tests for schemas, auth, route handlers, store logic, hooks, pages,
  SSE behavior, and client API behavior.

## API Contract

```text
POST   /api/auth/login          -> { accessToken, refreshToken, user }
POST   /api/auth/refresh        -> { accessToken }
GET    /api/jobs                -> Job[]                  auth required
POST   /api/jobs                -> Job                    auth required, body: { sourceUrl, title? }
GET    /api/jobs/:id            -> Job                    auth required
POST   /api/runs                -> { runId }              auth required, body: { jobId }
GET    /api/runs/:id            -> EncodeRun              auth required
GET    /api/runs/:id/events     -> text/event-stream      auth required
```

## Validation Rules

Job creation uses the shared schema in `lib/schemas.ts` on both client and server.

Source URLs must:

- be non-empty,
- be syntactically valid,
- use `http:` or `https:`,
- include a file path,
- end with `.mp4`, `.mov`, `.webm`, or `.mkv`.

The optional title is trimmed and capped at 80 characters. Empty title input is treated as absent so
the server/store logic can apply its default title behavior cleanly.

## Design Decisions

### Auth

Auth is intentionally mocked for the exercise. Tokens are HMAC-signed JWT-like strings issued by
`lib/server/auth.ts`.

- Access token TTL is short, around 60 seconds, so the refresh path is easy to exercise.
- Refresh tokens last longer and are exchanged through `POST /api/auth/refresh`.
- API routes use the `Authorization: Bearer <token>` header.
- Invalid or missing auth returns `401`.

### Refresh And Retry

The client API wrapper in `lib/client/api.ts` attaches the access token to requests. If a request gets
a `401`, it attempts one silent refresh and retries the original request once.

Concurrent 401s share a single in-flight refresh promise, which avoids sending multiple refresh
requests at the same time. If refresh fails, stored tokens are cleared and the auth provider is
notified through a browser event so the user can be returned to sign-in.

### SSE Authentication

Native `EventSource` cannot send custom `Authorization` headers, so the app uses
`@microsoft/fetch-event-source` for the run progress stream. This keeps SSE auth consistent with the
rest of the API: the access token is sent in the `Authorization` header instead of putting tokens in
query strings.

### Run State Machine

Run state is derived from a stored `startedAt` timestamp and the current clock. The state machine is a
pure calculation in `computeRun()`, which makes progress deterministic and straightforward to test.

The magic source URL below intentionally fails partway through a run:

```text
https://cdn.example.com/videos/corrupt.mp4
```

Jobs derive their visible status from the latest run, so the list/detail UI reflects RUNNING,
COMPLETED, and FAILED without duplicating run progress data in multiple places.

### State Storage

Jobs and runs are stored in module-level in-memory maps. This matches the brief and keeps the focus on
API boundaries, workflow modeling, streaming, and client state. Restarting the dev server clears data.

## Testing Strategy

The tests focus on behavior that would be costly to break:

- shared validation contracts,
- token issue/verify and refresh behavior,
- authenticated API route responses,
- run progress and terminal states,
- SSE lifecycle and cleanup,
- client refresh/retry behavior,
- React Query mutations and cache invalidation,
- form validation and server error display,
- job detail live-progress priority and terminal result handling.

Run them with:

```bash
npm run test:run
```

## Assumptions

- There is one hard-coded demo user.
- No real database, queue, worker, or media processing service is used.
- Simulated run progress is time-based rather than background-job based.
- SSE progress is polled from computed run state and closes when a terminal stage is reached.
- The UI favors clarity and workflow completeness over visual polish.

## What I Would Do Next

- Add a Playwright end-to-end test for login, create job, start run, and completed results.
- Persist jobs/runs in a real database.
- Move transcode execution into a background worker or queue.
- Add SSE reconnect/resume support after transient network failures.
- Add refresh-token rotation and server-side token revocation.
- Add optimistic create-job UI with rollback on failure.
