# Local setup and developer guide

This guide describes the repository that contains the implemented Campus Rooms application. The verified delivery path is the production build served by Express. No external database, Docker daemon, cloud account, or API key is required.

## 1. Prerequisites

| Tool | Requirement | Environment used during development |
| --- | --- | --- |
| Node.js | 24 or newer | 24.22.3 |
| npm | Included with Node.js | 11.x |
| Git | Any recent release | Used for version control |
| Browser | A current browser with native date/time inputs | Microsoft Edge on Windows |

The server imports `node:sqlite`, which is built into the required Node release. An older Node version may fail to import it. There is no PostgreSQL service to install.

The delivered checks ran on Windows. The code uses standard Node, web, and path resolution APIs and is expected to work on macOS/Linux, but those platforms were not separately exercised in this iteration.

## 2. Get the source and start

The remote repository is <https://github.com/VIZ0731/ITSE>. After cloning, run these commands from the repository root, which is the directory containing `package.json`.

```sh
git clone https://github.com/VIZ0731/ITSE.git
cd ITSE
npm ci
npm run build
npm start
```

`npm ci` installs the versions locked in `package-lock.json`; `npm install` is the equivalent when updating dependencies. The build first type-checks, then writes the Vite client bundle and the bundled Express server under `dist/`.

Expected startup output:

```text
Campus Rooms is listening at http://127.0.0.1:3000
Database: <project-root>/data/campus.db
```

Open <http://127.0.0.1:3000>. On the first start, the app creates the data directory/database as needed and seeds the schema, rooms, and two demo students. It listens on the loopback interface only.

### Demo credentials

Both accounts use `DemoPass123!`.

| Student | Email |
| --- | --- |
| Alice Demo | `alice@demo.itse.test` |
| Bob Demo | `bob@demo.itse.test` |

The login page displays these sample credentials because this is explicitly a local course demo. They are not secrets or production accounts.

## 3. Configuration

Defaults work without configuration. To customize, create a local `.env` from `.env.example`:

```powershell
Copy-Item .env.example .env
```

(In a POSIX shell, use `cp .env.example .env`.)

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port for the API/production server |
| `DATABASE_PATH` | `./data/campus.db` | SQLite path, resolved from the project root; `:memory:` is supported for ephemeral use |
| `SESSION_TTL_HOURS` | `8` | Absolute session duration in hours; may be a positive decimal |
| `COOKIE_SECURE` | `false` | Set `true` only when delivered over HTTPS; the local HTTP demo leaves it false |

The server entry and reset script load `.env` from the current project root if present. Values may also be supplied through the process environment. `.env` is ignored by Git; do not commit real credentials. The demo password hashes are generated at seed time and only stored in the local database.

## 4. Use the workflow

1. Sign in as Alice or Bob.
2. Select a room. Aurora has capacity 8, Birch 6, and Fjord 4. The fourth seeded room is inactive and does not appear.
3. The booking form suggests tomorrow 10:00–11:00 in Oslo. Change local date, start, or end, then confirm.
4. A confirmation appears. Try the same room/time again to see the conflict message; inputs remain intact.
5. Open **My bookings** to review history. Cancel an active booking and confirm inline. It becomes **Cancelled** and remains in history. Rebook the released interval to observe soft cancellation.
6. **Refresh** reloads history. **Sign out** revokes the server session.

Times are displayed and interpreted in `Europe/Oslo`, with daylight saving applied. The API stores and transports UTC instants. The full endpoint reference is in [api-contract.md](api-contract.md).

## 5. Developer commands

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | TypeScript check with no emitted files |
| `npm test` | Run API, concurrency, time-zone, and React UI tests once |
| `npm run test:api` | API integration and concurrency tests only |
| `npm run test:ui` | Mocked-fetch component workflow tests only |
| `npm run test:watch` | Keep Vitest running while editing |
| `npm run build:client` | Vite production client bundle only |
| `npm run build:server` | esbuild server bundle only |
| `npm run build` | Typecheck plus both production bundles |
| `npm start` | Serve the built API and static SPA from Express |
| `npm run dev` | Run the API watcher and Vite dev server together |
| `npm run dev:api` | Express API watcher on port 3000 using tsx |
| `npm run dev:web` | Vite frontend on port 5173 with `/api` proxied to 3000 |
| `npm run db:reset` | Delete the configured local SQLite database and sidecars |

`npm run dev` is provided for editing with hot reload. The release path tested end-to-end is `npm run build && npm start`; production correctness should not be inferred solely from a dev-server check.

## 6. Project layout

```text
src/server/index.ts          environment loading and process startup
src/server/app.ts            HTTP routes and validation
src/server/database.ts       schema, triggers, seeds, sessions, queries
src/client/App.tsx           session bootstrap and workspace shell
src/client/api.ts            JSON client and Oslo conversion/formatting
src/client/components/       login, rooms, booking form, history, help
src/client/styles.css        responsive visual system
tests/                       Vitest suites
docs/                        architecture, API, setup, verification
scripts/reset-db.mjs         local database reset helper
```

Suggested first reading order for a new team member: this guide, the rendered application, [architecture.md](architecture.md) for the overlap invariant and trade-offs, then [api-contract.md](api-contract.md) and the test beside any behavior being changed.

## 7. Reset and persistence

The SQLite file persists bookings and cancelled history across normal server restarts. To restore the original sample state:

1. Stop the running server.
2. Optionally back up any local database file you want to keep.
3. Run `npm run db:reset`.
4. Start again; schema and seed data are recreated automatically.

The reset command respects `DATABASE_PATH` from the environment or `.env`, removes that path and its `-wal`/`-shm` sidecars, and is intentionally destructive. It is only for the local demo database, never a production database or repository remote.

## 8. Troubleshooting

| Symptom | Checks |
| --- | --- |
| Startup reports missing `node:sqlite` | Run `node --version`; install Node 24+ and retry from a new terminal |
| Port already in use | Stop the earlier server, or set another `PORT` in `.env`/the environment |
| `npm run dev` opens the wrong port | Open the Vite URL printed for the frontend, normally <http://127.0.0.1:5173>; it proxies API calls to port 3000 |
| Page is blank after pulling changes | Re-run `npm run build`, then restart `npm start`; the built assets are ignored by Git |
| Unexpected sample/stale data | Stop the server, run `npm run db:reset`, start again; this erases local bookings |
| Signed in but requests fail after restarting with a different database | Sign in again; sessions live in SQLite |
| Sign-in appears not to persist on a remote host | Serve through HTTPS and set `COOKIE_SECURE=true`; local HTTP intentionally uses a non-Secure cookie |
| Automated test runner cannot start a worker/process | Ensure the repository and Node installation are on a normal local filesystem and local policy permits Node child processes; this project's test configuration uses Vitest worker threads |

For unexpected API responses, compare the JSON `error.code` and HTTP status with [api-contract.md](api-contract.md). Expected booking conflicts are part of normal use, not a server crash.
