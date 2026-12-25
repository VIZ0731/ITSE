# Engineering diagrams

These diagrams are part of the hand-off documentation. They are also embedded directly in the architecture article in the project knowledge base, so a reader does not need to download an attachment to follow the design.

## Contents

| File | What it explains | Source used to draw it |
| --- | --- | --- |
| `architecture-runtime.png` | Browser, HTTP client, Express API and embedded SQLite responsibilities | `src/client/App.tsx`, `src/client/api.ts`, `src/server/app.ts`, `src/server/database.ts` |
| `data-model-er.png` | Entity keys, relationships, delete rules and active-overlap invariant | Schema in `src/server/database.ts` |
| `booking-concurrency.png` | Why an immediate transaction and database trigger are needed for two simultaneous requests | Booking handler and trigger implementation; `tests/concurrency.test.ts` |
| `booking-state.png` | The active-to-cancelled transition and why cancelled rows do not block rebooking | Cancellation handler, schema checks and booking history UI |

## Keeping them accurate

The runtime booking rules are unchanged since release `38d1f2b`. The later cleanup changed presentation and documentation only. When a route, table, constraint or state transition changes, update the corresponding diagram in the same branch as the code and rerun the checks listed in `docs/verification-checklist.md`.

The diagrams deliberately use neutral colours and plain labels. Operational details such as test counts, known limits and release names belong in the verification checklist, not in a picture.
