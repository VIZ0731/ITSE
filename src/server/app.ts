import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express, {
  type CookieOptions,
  type ErrorRequestHandler,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import {
  type BookingRow,
  type BookingStatus,
  createSession,
  deleteSession,
  findStudentByCredentials,
  findStudentBySession,
  openDatabase,
  type Room,
  type Student,
} from './database.js';

const SESSION_COOKIE = 'itse_session';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

interface AppOptions {
  databasePath?: string;
  now?: () => number;
  sessionTtlMs?: number;
  cookieSecure?: boolean;
  staticDir?: string | null;
}

interface ValidationIssue {
  field: string;
  message: string;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: ValidationIssue[],
  ) {
    super(message);
  }
}

interface BookingDto {
  id: string;
  roomId: string;
  roomName: string;
  roomLocation: string;
  studentId: string;
  startsAt: string;
  endsAt: string;
  status: BookingStatus;
  createdAt: string;
  cancelledAt: string | null;
}

const BOOKING_SELECT = `
  SELECT b.id, b.room_id, b.student_id, b.starts_at, b.ends_at, b.status,
         b.created_at, b.cancelled_at, r.name AS room_name, r.location AS room_location
  FROM bookings AS b
  JOIN rooms AS r ON r.id = b.room_id
`;

function toBookingDto(row: BookingRow): BookingDto {
  return {
    id: row.id,
    roomId: row.room_id,
    roomName: row.room_name,
    roomLocation: row.room_location,
    studentId: row.student_id,
    startsAt: new Date(row.starts_at).toISOString(),
    endsAt: new Date(row.ends_at).toISOString(),
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
    cancelledAt: row.cancelled_at === null ? null : new Date(row.cancelled_at).toISOString(),
  };
}

function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!name) continue;
    try {
      result[name] = decodeURIComponent(value);
    } catch {
      result[name] = value;
    }
  }
  return result;
}

function parseInstant(value: unknown): number | null {
  if (typeof value !== 'string' || !INSTANT_PATTERN.test(value)) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function requiredText(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

export function createApp(options: AppOptions = {}) {
  const now = options.now ?? Date.now;
  const sessionTtlMs = options.sessionTtlMs ?? 8 * 60 * 60 * 1000;
  const db: DatabaseSync = openDatabase(options.databasePath ?? ':memory:');
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));

  const cookieOptions: CookieOptions = {
    httpOnly: true,
    sameSite: 'lax',
    secure: options.cookieSecure ?? false,
    path: '/',
  };

  function currentSession(req: Request): { student: Student; token: string } | null {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) return null;
    const student = findStudentBySession(db, token, now());
    return student ? { student, token } : null;
  }

  function requireStudent(req: Request): { student: Student; token: string } {
    const session = currentSession(req);
    if (!session) throw new HttpError(401, 'unauthenticated', 'Sign in to use this endpoint.');
    return session;
  }

  app.get('/api/health', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok' });
  });

  app.post('/api/auth/login', (req, res) => {
    const body = asRecord(req.body);
    const email = requiredText(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !password) {
      throw new HttpError(400, 'validation_error', 'Email and password are required.');
    }
    const student = findStudentByCredentials(db, email, password);
    if (!student) {
      throw new HttpError(401, 'invalid_credentials', 'Email or password is incorrect.');
    }
    const token = createSession(db, student.id, sessionTtlMs, now());
    res.cookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: sessionTtlMs });
    res.json({ student });
  });

  app.get('/api/auth/me', (req, res) => {
    const { student } = requireStudent(req);
    res.json({ student });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (token) deleteSession(db, token);
    res.clearCookie(SESSION_COOKIE, cookieOptions);
    res.status(204).end();
  });

  app.get('/api/rooms', (req, res) => {
    requireStudent(req);
    const rows = db
      .prepare(
        `SELECT id, name, capacity, location, is_active
         FROM rooms WHERE is_active = 1 ORDER BY name COLLATE NOCASE`,
      )
      .all() as unknown as Array<{
      id: string;
      name: string;
      capacity: number;
      location: string;
      is_active: number;
    }>;
    const rooms: Room[] = rows.map((row) => ({
      id: row.id,
      name: row.name,
      capacity: row.capacity,
      location: row.location,
      isActive: row.is_active === 1,
    }));
    res.json({ rooms });
  });

  app.post('/api/bookings', (req, res) => {
    const { student } = requireStudent(req);
    const body = asRecord(req.body);
    const issues: ValidationIssue[] = [];
    const roomId = requiredText(body.roomId);
    if (!roomId) {
      issues.push({ field: 'roomId', message: 'Choose a room.' });
    } else if (!UUID_PATTERN.test(roomId)) {
      issues.push({ field: 'roomId', message: 'roomId must be a UUID.' });
    }
    const startsAt = parseInstant(body.startsAt);
    if (startsAt === null) {
      issues.push({ field: 'startsAt', message: 'startsAt must be an ISO-8601 instant with a timezone.' });
    }
    const endsAt = parseInstant(body.endsAt);
    if (endsAt === null) {
      issues.push({ field: 'endsAt', message: 'endsAt must be an ISO-8601 instant with a timezone.' });
    }
    if (issues.length > 0) {
      throw new HttpError(400, 'validation_error', 'The booking request is invalid.', issues);
    }
    if (startsAt! <= now()) {
      throw new HttpError(400, 'invalid_interval', 'The start time must be in the future.');
    }
    if (endsAt! <= startsAt!) {
      throw new HttpError(400, 'invalid_interval', 'The end time must be later than the start time.');
    }

    const bookingId = randomUUID();
    const createdAt = now();
    db.exec('BEGIN IMMEDIATE');
    try {
      const room = db
        .prepare('SELECT id FROM rooms WHERE id = ? AND is_active = 1')
        .get(roomId!) as { id: string } | undefined;
      if (!room) throw new HttpError(404, 'room_not_found', 'That room does not exist or is unavailable.');
      db.prepare(
        `INSERT INTO bookings
           (id, room_id, student_id, starts_at, ends_at, status, created_at, cancelled_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, NULL)`,
      ).run(bookingId, room.id, student.id, startsAt!, endsAt!, createdAt);
      db.exec('COMMIT');
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // The transaction is already closed when SQLite raises an ABORT constraint error.
      }
      throw error;
    }
    const row = db.prepare(`${BOOKING_SELECT} WHERE b.id = ?`).get(bookingId) as unknown as BookingRow;
    res.status(201).json({ booking: toBookingDto(row) });
  });

  app.get('/api/bookings/me', (req, res) => {
    const { student } = requireStudent(req);
    const rows = db
      .prepare(`${BOOKING_SELECT} WHERE b.student_id = ? ORDER BY b.starts_at ASC, b.created_at ASC`)
      .all(student.id) as unknown as BookingRow[];
    res.json({ bookings: rows.map(toBookingDto) });
  });

  app.patch('/api/bookings/:id/cancel', (req, res) => {
    const { student } = requireStudent(req);
    const id = req.params.id;
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = db.prepare(`${BOOKING_SELECT} WHERE b.id = ?`).get(id) as unknown as
        | BookingRow
        | undefined;
      if (!existing) throw new HttpError(404, 'booking_not_found', 'That booking does not exist.');
      if (existing.student_id !== student.id) {
        throw new HttpError(403, 'forbidden', 'You can only cancel your own bookings.');
      }
      if (existing.status === 'active') {
        db.prepare("UPDATE bookings SET status = 'cancelled', cancelled_at = ? WHERE id = ?").run(
          now(),
          id,
        );
      }
      db.exec('COMMIT');
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Preserve the original error if SQLite already closed the transaction.
      }
      throw error;
    }
    const row = db.prepare(`${BOOKING_SELECT} WHERE b.id = ?`).get(id) as unknown as BookingRow;
    res.json({ booking: toBookingDto(row) });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { code: 'not_found', message: 'API route not found.' } });
  });

  const staticDir = options.staticDir === undefined ? resolve(process.cwd(), 'dist/client') : options.staticDir;
  if (staticDir && existsSync(resolve(staticDir, 'index.html'))) {
    app.use(express.static(staticDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      res.sendFile(resolve(staticDir, 'index.html'));
    });
  }

  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof HttpError) {
      res.status(error.status).json({
        error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) },
      });
      return;
    }
    const candidate = error as { type?: string; message?: string; code?: string };
    if (candidate?.type === 'entity.parse.failed') {
      res.status(400).json({ error: { code: 'invalid_json', message: 'Request body must be valid JSON.' } });
      return;
    }
    if (candidate?.message?.includes('booking_overlap')) {
      res.status(409).json({
        error: { code: 'booking_overlap', message: 'This room is already booked during that time.' },
      });
      return;
    }
    if (candidate?.code === 'ERR_SQLITE_ERROR' && candidate.message?.includes('locked')) {
      res.status(503).json({ error: { code: 'database_busy', message: 'The booking service is busy; please retry.' } });
      return;
    }
    console.error('Unhandled request error:', error);
    res.status(500).json({ error: { code: 'internal_error', message: 'An unexpected error occurred.' } });
  };
  app.use(errorHandler);

  let closed = false;
  return {
    app,
    db,
    close: () => {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}
