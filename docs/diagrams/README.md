# Engineering diagrams

The PNGs in this directory describe the final system on `main`, including the staff workspace and expired-session cleanup. They are embedded inline in the architecture article in the project knowledge base as well as readable here in the repository.

## Contents

| File | What it explains | Source of truth |
| --- | --- | --- |
| `architecture-runtime.png` | React 19 student and staff workspaces, same-origin Express 5 routes, six SQLite tables, startup migration/seed/session sweep, and the boundary between route validation and database-enforced rules | `src/client/App.tsx`, `src/client/api.ts`, `src/server/app.ts`, `src/server/database.ts` |
| `data-model-er.png` | Physical schema for `students`, `rooms`, `bookings`, `sessions`, `room_closures` and `audit_events`: keys, foreign-key delete actions, CHECK constraints, indexes and trigger-backed invariants | Schema and migrations in `src/server/database.ts` |
| `access-control-map.png` | Route-by-route access matrix for anonymous, student and staff callers, plus the login, hashed-session lookup, expiry cleanup and logout lifecycle | Route guards and session helpers in `src/server/app.ts` and `src/server/database.ts` |
| `booking-concurrency.png` | Why two students submitting the same room and interval cannot both succeed: immediate writer lock, overlap and closure triggers, rollback and HTTP 409 mapping | Booking handler, overlap triggers and `tests/concurrency.test.ts` |
| `staff-maintenance-transaction.png` | One `POST /api/staff/closures` write: guard and validation, locked availability check, closure insert, affected booking updates, audit appends, commit and the shared rollback boundary. Also notes the sibling room-offline path | Staff room and closure handlers plus `inTransaction()` and audit helpers in `src/server/app.ts` |
| `booking-state.png` | Terminal booking states and valid transitions (student cancellation, staff cancellation, automatic cancellation on offline/maintenance); separate maintenance window schedule/revoke states; rebooking creates a new row | Schema checks, cancellation/closure/room-status handlers and `tests/staff-ui.test.tsx` |

## Regenerating

The diagrams are drawings, not screenshots, so labels stay crisp when opened at full size. `generate_diagrams.py` is the reproducible source for all six PNGs. It uses Python 3 with Pillow and Windows Segoe UI / Consolas fonts; those are documentation-generation requirements only and are not added to the application's Node dependencies.

```powershell
python docs/diagrams/generate_diagrams.py
```

Run it from the repository root or any other directory; it writes the PNGs beside the script. Review the changed PNGs before committing because some labels are manually positioned around the timelines.

## Keeping them accurate

After a route, table, constraint, state transition or transaction boundary changes, update the affected diagrams and this table in the same branch as the code. Then run the checks in `docs/verification-checklist.md` and confirm the architecture article in Kremo shows the same version. The pictures intentionally omit test counts, artifact names and commit hashes; those belong in the verification record so a diagram does not become stale merely because another test was added.
