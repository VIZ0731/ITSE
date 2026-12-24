# Architecture and design decisions

## Scope and constraints

Campus Rooms demonstrates a complete reservation workflow for a software engineering course: a student can authenticate, discover bookable rooms, create a reservation, inspect only their own history, and cancel a reservation without losing the record. The project replaces earlier fragmented frontend mock components and a placeholder backend with one runnable system.

The chosen implementation assumes a small, self-contained demo that should start with one command after installation and should remain inspectable by a student team. It avoids cloud dependencies, an external database server, and an ORM. It is not a blueprint for a high-traffic distributed system; the trade-offs are explicit below.

## Runtime topology

```text
Browser
  React + Luxon bundle from dist/client
  fetch(credentials: same-origin)
            │
            ▼
Express app (one Node process in production)
  ├─ /api/*   JSON routes
  └─ static assets + GET fallback to index.html
            │
            ▼
node:sqlite DatabaseSync
  └─ data/campus.db (or :memory: in tests)
```

The API and SPA share an origin in production, so the session cookie needs no cross-origin configuration. During development Vite proxies `/api` to the Express port. The frontend never accesses SQLite directly.

`createApp()` is the composition root for tests and production. It accepts a database path, a clock (`now`), session lifetime, cookie `Secure` policy, and an optional static directory. This lets tests freeze time, use isolated in-memory or temporary databases, start two apps against one file, and disable static serving. The process entry reads environment variables and wires graceful shutdown.

## Data model

| Table | Important columns | Notes |
| --- | --- | --- |
| `students` | `id`, unique `email`, `full_name`, `password_hash` | Two seeded demo students; email comparison normalized at login |
| `rooms` | `id`, `name`, `capacity`, `location`, `is_active` | Inventory is seeded; inactive rooms are filtered from the catalogue and refused at creation |
| `bookings` | `id`, `room_id`, `student_id`, `starts_at`, `ends_at`, `status`, `created_at`, `cancelled_at` | Instant columns are integer Unix milliseconds; status is `active` or `cancelled` |
| `sessions` | `token_hash` primary key, `student_id`, `expires_at` | Expiry is checked on lookup; logout deletes the row |

Foreign keys are enabled. A check constraint requires `ends_at > starts_at`. Another requires `active` status to have no cancellation timestamp and `cancelled` status to have one. Indexes cover booking lookup by room/status/time, a student's chronological list, and session expiry.

Schema and seed statements are idempotent for a fresh database. This project does not include a versioned migration runner; if the schema evolves, a local demo database should be reset with `npm run db:reset`, which deletes only the configured local SQLite files. That command is intentionally destructive and is not a production backup tool.

## The booking invariant

### Rule

Two bookings conflict exactly when all conditions hold:

1. They reference the same room.
2. Both have status `active`.
3. The existing interval starts before the new interval ends.
4. The existing interval ends after the new interval starts.

Bookings are half-open intervals `[start, end)`. Touching endpoints are not an overlap. Cancelled records are historical and do not participate. The model books a room, not an individual seat, so a student can also hold two active bookings for the same time in different rooms; no requirement forbade that.

### Why the database enforces it

An application-only query followed by an insert is a time-of-check/time-of-use race. Two requests can both observe "no conflict" before either inserts. Serializing JavaScript with a mutex would only protect one process; the rule should hold even if another process or a script writes to the same database.

The schema installs:

- `bookings_no_overlap_insert`: before an active insert, `RAISE(ABORT, 'booking_overlap')` if any matching active interval exists.
- `bookings_no_overlap_update`: the same guard before an update that could reactivate or move a booking, excluding the row itself by `existing.id <> NEW.id`.

SQLite executes each trigger as part of the write. The application cannot bypass it by forgetting a service-layer check.

### Request serialization and rollback

The create handler validates the payload and checks room existence, then opens `BEGIN IMMEDIATE`, performs the conflict-relevant insert, and commits. If the trigger aborts the insert, the transaction rolls back and the API maps `booking_overlap` to HTTP `409`. With one synchronous SQLite connection per app, a competing writer either waits for the immediate transaction or surfaces busy/locked. File databases use WAL, foreign keys, and a five-second busy timeout. A busy condition becomes a retryable `503 database_busy`; tests exercise the deterministic trigger path rather than claiming to benchmark lock contention.

Tests start two Express apps on one temporary file and issue overlapping requests together. Exactly one inserts, one receives `409`, and a direct SQL insert violating the same room/time is also rejected. The UI receives the structured conflict and preserves the form.

### Trade-offs and alternatives

| Option | Why not chosen here |
| --- | --- |
| Check in React only | Trivial to bypass; another client or direct API request can double-book |
| Check then insert in Node | Race-prone across requests/processes without a wider lock and still bypassable by other writers |
| In-process JavaScript lock | Does not coordinate multiple processes and disappears on restart |
| PostgreSQL exclusion constraint | Strong production option, but adds an external server, driver, deployment, and transaction complexity beyond this local demo |
| Separate booking slots table | Would simplify fixed slots but restrict arbitrary start/end times and require slot generation |

SQLite writes are serialized, which is sufficient at course-demo load. Synchronous calls block that Node process for the short transaction; this is an explicit simplicity trade-off, not a claim of high throughput. A production service would move to a shared database with equivalent constraints and asynchronous access.

## Flows

### Login and session restore

1. The client posts email and password to `/api/auth/login`.
2. The server normalizes email lookup, verifies the salted `scrypt` hash with a timing-safe comparison, and creates a random 256-bit opaque token.
3. Only `SHA-256(token)` is stored in `sessions`, with expiry. The raw token is sent as an `HttpOnly`, `SameSite=Lax`, path `/` cookie; `Secure` follows configuration.
4. On mount the SPA calls `/api/auth/me`. A valid unexpired session returns the public student shape; `401` shows login; other failure shows a recoverable boot error with retry.
5. Logout deletes the server row and clears the cookie. The UI signs out only after the server confirms. A failure keeps the user signed in and shows an error.

Cookies with opaque server-side state were selected over storing a JWT in local storage. Logout can revoke access immediately, and JavaScript cannot read an `HttpOnly` cookie. No CSRF token is implemented; the demo relies on `SameSite=Lax`, same-origin JSON requests, and no CORS opt-in. A production deployment should add an explicit CSRF strategy, HTTPS, security headers, and rate limiting.

### Catalogue and creation

The SPA fetches active rooms. The catalogue separates loading, error/retry, empty, and card states. Selecting a card mounts a room-keyed form so changing rooms resets its local state. The form defaults to tomorrow in Oslo with 10:00–11:00 and a 15-minute input step.

The browser converts local date/time fields with Luxon to an ISO UTC instant. It rejects missing values and an end at or before the start for immediate feedback. On submit it disables the fieldset and submit button while awaiting the API. The server independently:

1. Checks UUID syntax and that timestamps are ISO instants with `Z` or an explicit offset.
2. Checks room existence and `isActive`.
3. Checks `startsAt > now` and `endsAt > startsAt`.
4. Runs the immediate transaction and insert with server-generated UUID, owner, status, and creation time.
5. Returns a joined booking DTO containing room name/location as well as IDs.

On `409 booking_overlap`, all field values stay as entered and an alert explains that the time is unavailable. Other failures show a safe API or network message. Success displays a formatted confirmation and marks the booking list for a fresh fetch when opened.

### Viewing and cancellation

`GET /api/bookings/me` filters by the authenticated student's ID and orders by start time then creation time. It includes cancelled rows, so history is preserved. The UI displays a loading state, empty state, error alert, or list.

Cancellation is a two-step inline confirmation rather than a browser dialog. The PATCH route scopes lookup to the caller's own booking. Missing booking returns `404`; another student's booking returns `403`. An active row is updated atomically to `cancelled` with `cancelled_at = now` and returned. An already cancelled row returns `200` unchanged, making retries idempotent. Updating status causes the overlap trigger's active condition to be false, releasing the slot. Because rows are never deleted, the history list still shows the reservation with a muted badge and no cancel action.

## Time-zone policy

All persisted instants are UTC. Europe/Oslo is a display and input-zone concern:

- API timestamps are ISO-8601 UTC with `Z` (from milliseconds).
- Frontend local wall times are interpreted in `Europe/Oslo` using the IANA database via Luxon, correctly applying UTC+1 winter and UTC+2 summer.
- The UI labels local time, and lists show one date when start and end fall on the same Oslo day, otherwise both.
- The server never reinterprets an offset timestamp as local time; it compares instants.

Date inputs have no inherent zone. The app deliberately attaches Oslo. Ambiguous or nonexistent wall times at daylight-saving transitions follow Luxon's IANA rules; those edge transitions are not separately tested in this iteration.

## Frontend structure and visual system

React function components hold local workflow state; there is no global state library or router. Navigation between Rooms, My bookings, and Help is a typed view state. This is enough for a single-page demo and keeps dependencies small.

The design uses a deep evergreen sidebar, warm paper background, cream cards, amber accents, and serif display headings. Layouts reflow from a three/two-column catalogue with sticky sidebar to a single column with expandable navigation. Focus outlines are visible; motion is limited and disabled for reduced-motion preferences. Demo status and sample accounts are labeled in the interface. There are no external asset URLs or remote fonts.

## Error-handling model

The API uses a consistent JSON envelope with a machine-readable code and a human-readable message. Validation details name fields without exposing internals. Unknown `/api` routes return JSON `404`. Malformed JSON is caught separately. The global error handler maps overlap, busy database, and other failures; unexpected failures are logged server-side and returned as generic `500 internal_error`.

The frontend `api()` wrapper centralizes same-origin credentials, JSON headers, network failure, `204` handling, unreadable responses, and server error mapping. Components own their loading/error state so one failure does not blank the whole workspace.

## Verification strategy

- **API integration tests** use Supertest against `createApp` with an in-memory database and injected clock. They cover session cookies, revocation, validation boundaries, inactive/unknown rooms, overlap shapes, ownership, cancellation, and reopening a file database.
- **Concurrency tests** use two apps and a shared temporary SQLite file plus a raw SQL probe.
- **Time tests** cover winter/summer offsets, invalid values, same-day and cross-midnight formatting.
- **UI tests** run React in jsdom with Testing Library and mocked fetch. They cover real component state transitions, including a `409` response preserving fields and the confirmation/cancellation flow.
- **Build and live smoke check** run TypeScript, Vite production build, esbuild server bundle, then launch the built server and operate it in Edge with HTTP checks.

The automated UI tests mock transport and cannot prove visual polish or every real-browser event. The live Edge check addresses the main golden path and conflict feedback for one environment, not all browsers or devices.
