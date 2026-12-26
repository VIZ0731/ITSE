# API contract

The Express API is JSON over HTTP. Requests with a body should send `Content-Type: application/json`; JSON bodies are limited to 32 KB. In production the API and SPA share an origin. Development uses the Vite `/api` proxy.

## Authentication

Login returns an opaque session cookie named `itse_session`:

```http
Set-Cookie: itse_session=<64 hex characters>; Max-Age=28800; Path=/; HttpOnly; SameSite=Lax
```

`Secure` is added when `COOKIE_SECURE=true`. The browser sends the cookie automatically on same-origin requests when `fetch` uses `credentials: 'same-origin'`. The raw token is never returned in JSON. Logout clears it and deletes the server-side digest.

Protected endpoints require a valid, unexpired session:

| Method and path | Access |
| --- | --- |
| `GET /api/health` | Public |
| `POST /api/auth/login` | Public |
| `GET /api/auth/me` | Session |
| `POST /api/auth/logout` | Session |
| `GET /api/rooms` | Session |
| `POST /api/bookings` | Session |
| `GET /api/bookings/me` | Session |
| `PATCH /api/bookings/:id/cancel` | Session; caller must own the booking |

Missing, unknown, or expired sessions return `401 unauthenticated`.

Expired session rows are deleted during database open, login, and authenticated lookup. Presenting a stale cookie also clears other expired rows; unexpired sessions are left untouched.

## Shared object shapes

### Student

```json
{
  "id": "11111111-1111-4111-8111-111111111111",
  "email": "alice@demo.itse.test",
  "fullName": "Alice Demo"
}
```

The password hash is never serialized.

### Room

```json
{
  "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  "name": "Fjord Study Room",
  "capacity": 4,
  "location": "Demo library, floor 1",
  "isActive": true
}
```

Rooms returned by the catalogue are always active. IDs for the other active rooms are `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2` (Birch Group Room, capacity 6) and `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3` (Aurora Meeting Room, capacity 8). The inactive archive room is never returned or bookable.

### Booking

```json
{
  "id": "b1fca670-3a71-4f8c-bfca-97e4bf260a02",
  "roomId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  "roomName": "Fjord Study Room",
  "roomLocation": "Demo library, floor 1",
  "studentId": "11111111-1111-4111-8111-111111111111",
  "startsAt": "2030-01-16T09:00:00.000Z",
  "endsAt": "2030-01-16T10:00:00.000Z",
  "status": "active",
  "createdAt": "2030-01-15T08:00:00.000Z",
  "cancelledAt": null
}
```

Example IDs are illustrative; IDs are generated per booking. Instant fields are UTC ISO strings. `status` is `active` or `cancelled`. `cancelledAt` is an instant only for cancelled history.

### Error envelope

```json
{
  "error": {
    "code": "booking_overlap",
    "message": "This room is already booked during that time."
  }
}
```

`code` is stable for clients to branch on. `message` is safe to display. Validation errors additionally contain `details`, an array of `{ "field": "...", "message": "..." }`.

## Endpoints

### `GET /api/health`

No authentication or database mutation. Returns:

```json
{ "status": "ok" }
```

### `POST /api/auth/login`

Request:

```json
{ "email": "alice@demo.itse.test", "password": "DemoPass123!" }
```

Email lookup is case-insensitive. Success is `200` with the cookie and `{ "student": { ... } }`. Missing or non-string fields return `400 validation_error`. An unknown email or wrong password both return `401 invalid_credentials` with a generic message and no cookie, avoiding account enumeration.

### `GET /api/auth/me`

Success is `200 { "student": { ... } }`. Used on page load to restore authentication. No valid session gives `401 unauthenticated`.

### `POST /api/auth/logout`

Deletes the current session row if present, clears the cookie, and returns `204` with no body. The frontend does not treat sign-out as complete until this request succeeds.

### `GET /api/rooms`

Returns active rooms in name order:

```json
{
  "rooms": [
    { "id": "...", "name": "Aurora Meeting Room", "capacity": 8, "location": "Demo student centre, floor 1", "isActive": true },
    { "id": "...", "name": "Birch Group Room", "capacity": 6, "location": "Demo library, floor 2", "isActive": true },
    { "id": "...", "name": "Fjord Study Room", "capacity": 4, "location": "Demo library, floor 1", "isActive": true }
  ]
}
```

### `POST /api/bookings`

Request:

```json
{
  "roomId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  "startsAt": "2030-01-16T10:00:00+01:00",
  "endsAt": "2030-01-16T11:00:00+01:00"
}
```

The example is 10:00 to 11:00 in Oslo winter time. Offsets are accepted; the server normalizes to UTC and returns `2030-01-16T09:00:00.000Z` through `10:00:00.000Z`. A local string without offset, such as `2030-01-16T10:00`, is invalid, as is a date-only string or numeric timestamp.

#### Daylight-saving boundaries

The API receives instants, not bare Oslo wall times. Explicit offsets let a caller identify a particular occurrence when clocks fall back. On 27 October 2030, for example, these are different absolute intervals even though their local text looks the same:

```text
2030-10-27T02:30:00+02:00 -> 2030-10-27T00:30:00.000Z (earlier occurrence)
2030-10-27T02:30:00+01:00 -> 2030-10-27T01:30:00.000Z (later occurrence)
```

Both requests are valid when their explicit offsets describe a future interval. The API preserves the distinction when normalising to UTC and when checking overlap. It does not guess an offset for omitted or invalid offset text.

The Europe/Oslo form applies this browser-side policy:

- A spring-forward wall time that does not exist, such as 02:30 on 31 March 2030, is rejected in the form before any request is sent. It is not silently moved to 03:30.
- An autumn wall time that occurs twice, such as 02:30 on 27 October 2030, uses the earlier occurrence at UTC+02:00. The confirmation explicitly tells the student that the earlier occurrence was selected.
- Times outside a transition follow their normal Oslo offset. The local boundary tests cover winter, summer, gap and repeated-hour cases.

Validation and conflict conditions:

| Condition | Status | Code |
| --- | --- | --- |
| Missing body/fields, invalid types or UUID, timestamp without explicit offset | `400` | `validation_error` |
| Start not later than server's current time, or end not later than start | `400` | `invalid_interval` |
| Room UUID does not exist or room is inactive | `404` | `room_not_found` |
| Same room has any active booking satisfying `existing.start < requested.end && existing.end > requested.start` | `409` | `booking_overlap` |
| Database is temporarily busy | `503` | `database_busy` |

On success, `201 { "booking": { ... } }` contains the authenticated student's ID, active status, server timestamps, and joined room name/location. The frontend is not allowed to specify an owner, status, or creation time.

Intervals touch at endpoints without overlapping: if 10:00 to 12:00 exists, both 08:00 to 10:00 and 12:00 to 14:00 can be created in that room. One minute of intersection is enough to reject. Cancelled rows do not participate.

### `GET /api/bookings/me`

Returns `200 { "bookings": [ ... ] }` for the session owner only, including cancelled history, sorted by start ascending then creation ascending. An authenticated student with no records receives `200 { "bookings": [] }`. The route has no parameter from which a caller could request another student's list.

### `PATCH /api/bookings/:id/cancel`

No request body is needed. Outcomes:

| Condition | Result |
| --- | --- |
| Active booking owned by caller | `200`, status becomes `cancelled`, `cancelledAt` set to server time |
| Already cancelled booking owned by caller | `200`, nothing changes; repeat is idempotent |
| Booking exists but belongs to another student | `403 forbidden`; row unchanged |
| Booking ID does not exist | `404 booking_not_found` |
| Malformed/unknown ID that still reaches route lookup | Not found, `404 booking_not_found` |

Cancellation is soft: the row remains visible to its owner and continues to consume no active capacity. A new booking may then use the released interval.

### Unknown routes and malformed bodies

- Unknown `/api/*` route: `404 { "error": { "code": "not_found", "message": "API route not found." } }`.
- Malformed JSON request body: `400 { "error": { "code": "invalid_json", "message": "Request body must be valid JSON." } }`.
- Non-API GET routes in production serve static assets or the SPA `index.html` fallback.
- Unexpected exceptions: logged server-side; client receives `500 internal_error` without internals.

## Minimal HTTP session example

```sh
# 1. Save the login cookie
curl -i -c cookies.txt \
  -H "Content-Type: application/json" \
  -d '{"email":"alice@demo.itse.test","password":"DemoPass123!"}' \
  http://127.0.0.1:3000/api/auth/login

# 2. List active rooms
curl -b cookies.txt http://127.0.0.1:3000/api/rooms

# 3. Create a booking (replace the room ID with one from step 2)
curl -i -b cookies.txt \
  -H "Content-Type: application/json" \
  -d '{"roomId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1","startsAt":"2030-01-16T09:00:00.000Z","endsAt":"2030-01-16T10:00:00.000Z"}' \
  http://127.0.0.1:3000/api/bookings

# 4. Repeat with the same details to observe 409 booking_overlap
# 5. Replace <booking-id> with the ID returned by step 3
curl -b cookies.txt -X PATCH http://127.0.0.1:3000/api/bookings/<booking-id>/cancel

# 6. Confirm the cancelled record remains in history
curl -b cookies.txt http://127.0.0.1:3000/api/bookings/me
```

The dates in the example are in the future relative to this course demo's 2026 evaluation period. The server clock, not the browser clock, decides whether a start is past.

## Staff workspace routes

The seeded staff account is `staff@demo.itse.test` with password `DemoPass123!`. Login and `/api/auth/me` return `role: "student"` or `"staff"`. Every route below requires a staff session: an anonymous caller gets `401`, a student gets `403 forbidden`. The student booking routes reject staff sessions with `403`.

| Method and path | Request | Result |
| --- | --- | --- |
| `GET /api/staff/rooms` | none | All rooms including hidden ones |
| `POST /api/staff/rooms` | `name`, `capacity`, `location` | `201` room; duplicate name `409 room_name_taken` |
| `PATCH /api/staff/rooms/:id` | Any of `name`, `capacity`, `location` | Updated room; `404 room_not_found` |
| `PATCH /api/staff/rooms/:id/status` | `isActive`, optional `reason` | Room and count of cancelled upcoming bookings |
| `GET /api/staff/closures` | none | Unrevoked maintenance windows, soonest first |
| `POST /api/staff/closures` | `roomId`, `startsAt`, `endsAt`, `reason` | `201` closure and count of cancelled overlaps |
| `PATCH /api/staff/closures/:id/revoke` | none | Idempotent revocation; ended window is `409 closure_ended` |
| `GET /api/staff/bookings` | none | All reservations with student name/email and cancellation reason |
| `PATCH /api/staff/bookings/:id/cancel` | `reason` | Cancelled booking; repeat is idempotent |
| `GET /api/staff/audit` | none | Newest 100 staff actions with actor and JSON details |

Room names are 2-80 characters and unique ignoring case; capacity is an integer from 1 to 100; location is 2-120 characters. Closure and cancellation reasons are trimmed and must be 2-200 characters. Maintenance timestamps use the same explicit-offset rule as bookings and must be entirely in the future. Active closures cannot overlap; adjacent intervals are allowed. A new student booking overlapping an active closure returns `409 room_maintenance` with the staff reason in the message.

Taking a room offline cancels its active bookings whose end is after the server's current time, sets each `cancellationReason`, writes one `booking.cancelled` audit row per booking and one `room.status_changed` row, all in one transaction. Restoring a room changes only `is_active`; cancelled history stays cancelled. Scheduling a closure similarly cancels overlapping active bookings and appends one audit row per cancellation plus `maintenance.scheduled`. Removing a window does not restore those reservations.

Audit actions are `room.created`, `room.updated`, `room.status_changed`, `maintenance.scheduled`, `maintenance.revoked` and `booking.cancelled`. `details` records the changed room fields, before/after values or cancellation cause. The API exposes no update or delete operation for audit events, and SQLite triggers abort direct `UPDATE` or `DELETE` on `audit_events` with `audit_immutable`.
