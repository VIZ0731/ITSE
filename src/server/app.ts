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
  deleteExpiredSessions,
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
  cancellationReason: string | null;
}

interface StaffBookingDto extends BookingDto {
  studentName: string;
  studentEmail: string;
}

interface ClosureRow {
  id: string;
  room_id: string;
  room_name: string;
  starts_at: number;
  ends_at: number;
  reason: string;
  created_by: string;
  created_by_name: string;
  created_at: number;
  revoked_at: number | null;
}

interface AuditRow {
  id: string;
  occurred_at: number;
  actor_id: string;
  actor_name: string;
  actor_email: string;
  action: string;
  entity_type: 'room' | 'booking' | 'maintenance';
  entity_id: string;
  summary: string;
  details: string;
}

const BOOKING_SELECT = `
  SELECT b.id, b.room_id, b.student_id, b.starts_at, b.ends_at, b.status,
         b.created_at, b.cancelled_at, b.cancellation_reason,
         r.name AS room_name, r.location AS room_location,
         s.full_name AS student_name, s.email AS student_email
  FROM bookings AS b
  JOIN rooms AS r ON r.id = b.room_id
  JOIN students AS s ON s.id = b.student_id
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
    cancellationReason: row.cancellation_reason ?? null,
  };
}

function toStaffBookingDto(row: BookingRow): StaffBookingDto {
  return { ...toBookingDto(row), studentName: row.student_name ?? '', studentEmail: row.student_email ?? '' };
}

function toRoomDto(row: { id: string; name: string; capacity: number; location: string; is_active: number }): Room {
  return { id: row.id, name: row.name, capacity: row.capacity, location: row.location, isActive: row.is_active === 1 };
}

function toClosureDto(row: ClosureRow) {
  return {
    id: row.id,
    roomId: row.room_id,
    roomName: row.room_name,
    startsAt: new Date(row.starts_at).toISOString(),
    endsAt: new Date(row.ends_at).toISOString(),
    reason: row.reason,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    createdAt: new Date(row.created_at).toISOString(),
    revokedAt: row.revoked_at === null ? null : new Date(row.revoked_at).toISOString(),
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
  deleteExpiredSessions(db, now());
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

  function requireLearner(req: Request): { student: Student; token: string } {
    const session = requireStudent(req);
    if (session.student.role !== 'student') {
      throw new HttpError(403, 'forbidden', 'This endpoint is for student accounts.');
    }
    return session;
  }

  function requireStaff(req: Request): { student: Student; token: string } {
    const session = requireStudent(req);
    if (session.student.role !== 'staff') {
      throw new HttpError(403, 'forbidden', 'Staff access is required.');
    }
    return session;
  }

  function inTransaction<T>(work: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // SQLite already closed the transaction when a trigger aborted the statement.
      }
      throw error;
    }
  }

  function audit(
    actor: Student,
    action: string,
    entityType: 'room' | 'booking' | 'maintenance',
    entityId: string,
    summary: string,
    details: Record<string, unknown>,
  ): void {
    db.prepare(
      `INSERT INTO audit_events
         (id, occurred_at, actor_id, actor_name, actor_email, action, entity_type, entity_id, summary, details)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(randomUUID(), now(), actor.id, actor.fullName, actor.email, action, entityType, entityId, summary, JSON.stringify(details));
  }

  function getRoom(id: string): Room | undefined {
    const row = db.prepare('SELECT id, name, capacity, location, is_active FROM rooms WHERE id = ?').get(id) as
      | { id: string; name: string; capacity: number; location: string; is_active: number }
      | undefined;
    return row ? toRoomDto(row) : undefined;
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
    const rooms: Room[] = rows.map(toRoomDto);
    res.json({ rooms });
  });

  app.post('/api/bookings', (req, res) => {
    const { student } = requireLearner(req);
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
      const closure = db
        .prepare(
          `SELECT reason FROM room_closures
           WHERE room_id = ? AND revoked_at IS NULL AND starts_at < ? AND ends_at > ?
           LIMIT 1`,
        )
        .get(room.id, endsAt!, startsAt!) as { reason: string } | undefined;
      if (closure) {
        throw new HttpError(409, 'room_maintenance', `The room is closed for maintenance: ${closure.reason}`);
      }
      db.prepare(
        `INSERT INTO bookings
           (id, room_id, student_id, starts_at, ends_at, status, created_at, cancelled_at, cancellation_reason)
         VALUES (?, ?, ?, ?, ?, 'active', ?, NULL, NULL)`,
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
    const { student } = requireLearner(req);
    const rows = db
      .prepare(`${BOOKING_SELECT} WHERE b.student_id = ? ORDER BY b.starts_at ASC, b.created_at ASC`)
      .all(student.id) as unknown as BookingRow[];
    res.json({ bookings: rows.map(toBookingDto) });
  });

  app.patch('/api/bookings/:id/cancel', (req, res) => {
    const { student } = requireLearner(req);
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
        db.prepare("UPDATE bookings SET status = 'cancelled', cancelled_at = ?, cancellation_reason = NULL WHERE id = ?").run(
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

  const CLOSURE_SELECT = `
    SELECT c.id, c.room_id, c.starts_at, c.ends_at, c.reason, c.created_by, c.created_at, c.revoked_at,
           r.name AS room_name, creator.full_name AS created_by_name
    FROM room_closures AS c
    JOIN rooms AS r ON r.id = c.room_id
    JOIN students AS creator ON creator.id = c.created_by
  `;

  function getClosure(id: string): ClosureRow | undefined {
    return db.prepare(`${CLOSURE_SELECT} WHERE c.id = ?`).get(id) as unknown as ClosureRow | undefined;
  }

  function roomIssues(name: string | null, capacity: unknown, location: string | null): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    if (!name || name.length < 2 || name.length > 80) {
      issues.push({ field: 'name', message: 'Room name must contain 2 to 80 characters.' });
    }
    if (typeof capacity !== 'number' || !Number.isInteger(capacity) || capacity < 1 || capacity > 100) {
      issues.push({ field: 'capacity', message: 'Capacity must be a whole number from 1 to 100.' });
    }
    if (!location || location.length < 2 || location.length > 120) {
      issues.push({ field: 'location', message: 'Location must contain 2 to 120 characters.' });
    }
    return issues;
  }

  function reasonIssue(reason: unknown, field = 'reason'): string | null {
    if (typeof reason !== 'string') return 'Give a short reason.';
    const trimmed = reason.trim();
    return trimmed.length >= 2 && trimmed.length <= 200 ? null : 'Reason must contain 2 to 200 characters.';
  }

  app.get('/api/staff/rooms', (req, res) => {
    requireStaff(req);
    const rows = db
      .prepare('SELECT id, name, capacity, location, is_active FROM rooms ORDER BY name COLLATE NOCASE')
      .all() as unknown as Array<{ id: string; name: string; capacity: number; location: string; is_active: number }>;
    res.json({ rooms: rows.map(toRoomDto) });
  });

  app.post('/api/staff/rooms', (req, res) => {
    const { student: staff } = requireStaff(req);
    const body = asRecord(req.body);
    const name = requiredText(body.name);
    const location = requiredText(body.location);
    const issues = roomIssues(name, body.capacity, location);
    if (issues.length > 0) throw new HttpError(400, 'validation_error', 'The room details are invalid.', issues);
    const roomId = randomUUID();
    inTransaction(() => {
      const duplicate = db.prepare('SELECT id FROM rooms WHERE name = ? COLLATE NOCASE').get(name) as
        | { id: string }
        | undefined;
      if (duplicate) throw new HttpError(409, 'room_name_taken', 'A room with that name already exists.');
      db.prepare('INSERT INTO rooms (id, name, capacity, location, is_active) VALUES (?, ?, ?, ?, 1)').run(
        roomId,
        name,
        body.capacity as number,
        location,
      );
      audit(
        staff,
        'room.created',
        'room',
        roomId,
        `Created room ${name}.`,
        { name, capacity: body.capacity, location },
      );
    });
    res.status(201).json({ room: getRoom(roomId) });
  });

  app.patch('/api/staff/rooms/:id', (req, res) => {
    const { student: staff } = requireStaff(req);
    const id = String(req.params.id);
    const body = asRecord(req.body);
    const supplied = ['name', 'capacity', 'location'].filter((field) => field in body);
    if (supplied.length === 0) {
      throw new HttpError(400, 'validation_error', 'Provide a room name, capacity or location to update.');
    }
    const issues: ValidationIssue[] = [];
    if ('name' in body) {
      const name = requiredText(body.name);
      if (!name || name.length < 2 || name.length > 80) {
        issues.push({ field: 'name', message: 'Room name must contain 2 to 80 characters.' });
      }
    }
    if ('capacity' in body) {
      const capacity = body.capacity;
      if (typeof capacity !== 'number' || !Number.isInteger(capacity) || capacity < 1 || capacity > 100) {
        issues.push({ field: 'capacity', message: 'Capacity must be a whole number from 1 to 100.' });
      }
    }
    if ('location' in body) {
      const location = requiredText(body.location);
      if (!location || location.length < 2 || location.length > 120) {
        issues.push({ field: 'location', message: 'Location must contain 2 to 120 characters.' });
      }
    }
    if (issues.length > 0) throw new HttpError(400, 'validation_error', 'The room details are invalid.', issues);
    inTransaction(() => {
      const existing = getRoom(id);
      if (!existing) throw new HttpError(404, 'room_not_found', 'That room does not exist.');
      const name = 'name' in body ? (requiredText(body.name) as string) : existing.name;
      const location = 'location' in body ? (requiredText(body.location) as string) : existing.location;
      const capacity = 'capacity' in body ? (body.capacity as number) : existing.capacity;
      const changed = ['name', 'capacity', 'location'].filter((field) => {
        const key = field as 'name' | 'capacity' | 'location';
        return ({ name, capacity, location })[key] !== existing[key];
      });
      if (changed.length === 0) return;
      const duplicate = db
        .prepare('SELECT id FROM rooms WHERE name = ? COLLATE NOCASE AND id <> ?')
        .get(name, id) as { id: string } | undefined;
      if (duplicate) throw new HttpError(409, 'room_name_taken', 'A room with that name already exists.');
      db.prepare('UPDATE rooms SET name = ?, capacity = ?, location = ? WHERE id = ?').run(name, capacity, location, id);
      audit(staff, 'room.updated', 'room', id, `Updated room ${existing.name}.`, {
        changed,
        before: existing,
        after: { ...existing, name, capacity, location },
      });
    });
    res.json({ room: getRoom(id) });
  });

  app.patch('/api/staff/rooms/:id/status', (req, res) => {
    const { student: staff } = requireStaff(req);
    const id = String(req.params.id);
    const body = asRecord(req.body);
    if (typeof body.isActive !== 'boolean') {
      throw new HttpError(400, 'validation_error', 'isActive must be true or false.');
    }
    if ('reason' in body && body.reason !== undefined) {
      const issue = reasonIssue(body.reason);
      if (issue) throw new HttpError(400, 'validation_error', issue, [{ field: 'reason', message: issue }]);
    }
    const isActive = body.isActive;
    const reason = !isActive ? (requiredText(body.reason) ?? 'Room taken offline by staff.') : '';
    let cancelledBookings = 0;
    inTransaction(() => {
      const existing = getRoom(id);
      if (!existing) throw new HttpError(404, 'room_not_found', 'That room does not exist.');
      if (existing.isActive === isActive) return;
      const changedAt = now();
      if (!isActive) {
        const affected = db
          .prepare(`${BOOKING_SELECT} WHERE b.room_id = ? AND b.status = 'active' AND b.ends_at > ?`)
          .all(id, changedAt) as unknown as BookingRow[];
        for (const booking of affected) {
          db.prepare(
            "UPDATE bookings SET status = 'cancelled', cancelled_at = ?, cancellation_reason = ? WHERE id = ?",
          ).run(changedAt, reason, booking.id);
          cancelledBookings += 1;
          audit(staff, 'booking.cancelled', 'booking', booking.id, `Cancelled booking for ${existing.name}: room taken offline.`, {
            bookingId: booking.id,
            roomId: existing.id,
            roomName: existing.name,
            studentId: booking.student_id,
            startsAt: new Date(booking.starts_at).toISOString(),
            endsAt: new Date(booking.ends_at).toISOString(),
            previousStatus: 'active',
            reason,
            cause: 'room_deactivated',
          });
        }
      }
      db.prepare('UPDATE rooms SET is_active = ? WHERE id = ?').run(isActive ? 1 : 0, id);
      audit(
        staff,
        'room.status_changed',
        'room',
        id,
        isActive ? `Restored room ${existing.name} to the catalogue.` : `Took room ${existing.name} offline.`,
        { roomName: existing.name, previousIsActive: existing.isActive, isActive, reason: reason || null, cancelledBookings },
      );
    });
    res.json({ room: getRoom(id), cancelledBookings });
  });

  app.get('/api/staff/closures', (req, res) => {
    requireStaff(req);
    const rows = db
      .prepare(`${CLOSURE_SELECT} WHERE c.revoked_at IS NULL ORDER BY c.starts_at ASC`)
      .all() as unknown as ClosureRow[];
    res.json({ closures: rows.map(toClosureDto) });
  });

  app.post('/api/staff/closures', (req, res) => {
    const { student: staff } = requireStaff(req);
    const body = asRecord(req.body);
    const roomId = requiredText(body.roomId);
    const startsAt = parseInstant(body.startsAt);
    const endsAt = parseInstant(body.endsAt);
    const issues: ValidationIssue[] = [];
    if (!roomId || !UUID_PATTERN.test(roomId)) issues.push({ field: 'roomId', message: 'Choose a room.' });
    if (startsAt === null) issues.push({ field: 'startsAt', message: 'startsAt must be an ISO-8601 instant with a timezone.' });
    if (endsAt === null) issues.push({ field: 'endsAt', message: 'endsAt must be an ISO-8601 instant with a timezone.' });
    const reasonProblem = reasonIssue(body.reason);
    if (reasonProblem) issues.push({ field: 'reason', message: reasonProblem });
    if (issues.length > 0) throw new HttpError(400, 'validation_error', 'The maintenance window is invalid.', issues);
    if (endsAt! <= startsAt!) throw new HttpError(400, 'invalid_interval', 'The end time must be later than the start time.');
    if (startsAt! < now()) throw new HttpError(400, 'invalid_interval', 'Maintenance must start now or later.');
    const reason = (body.reason as string).trim();
    const createdAt = now();
    const closureId = randomUUID();
    let cancelledBookings = 0;
    inTransaction(() => {
      const room = getRoom(roomId!);
      if (!room) throw new HttpError(404, 'room_not_found', 'That room does not exist.');
      if (!room.isActive) throw new HttpError(409, 'room_inactive', 'Restore the room before scheduling maintenance.');
      const overlapping = db
        .prepare(
          `SELECT id FROM room_closures
           WHERE room_id = ? AND revoked_at IS NULL AND starts_at < ? AND ends_at > ? LIMIT 1`,
        )
        .get(room.id, endsAt!, startsAt!) as { id: string } | undefined;
      if (overlapping) {
        throw new HttpError(409, 'maintenance_overlap', 'That room already has maintenance during part of this window.');
      }
      db.prepare(
        `INSERT INTO room_closures
           (id, room_id, starts_at, ends_at, reason, created_by, created_at, revoked_at, revoked_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
      ).run(closureId, room.id, startsAt!, endsAt!, reason, staff.id, createdAt);
      const affected = db
        .prepare(
          `${BOOKING_SELECT}
           WHERE b.room_id = ? AND b.status = 'active' AND b.starts_at < ? AND b.ends_at > ?
           ORDER BY b.starts_at ASC`,
        )
        .all(room.id, endsAt!, startsAt!) as unknown as BookingRow[];
      for (const booking of affected) {
        db.prepare(
          "UPDATE bookings SET status = 'cancelled', cancelled_at = ?, cancellation_reason = ? WHERE id = ?",
        ).run(createdAt, reason, booking.id);
        cancelledBookings += 1;
        audit(staff, 'booking.cancelled', 'booking', booking.id, `Cancelled booking for ${room.name} during maintenance.`, {
          bookingId: booking.id,
          roomId: room.id,
          roomName: room.name,
          studentId: booking.student_id,
          studentName: booking.student_name ?? '',
          startsAt: new Date(booking.starts_at).toISOString(),
          endsAt: new Date(booking.ends_at).toISOString(),
          previousStatus: 'active',
          reason,
          cause: 'maintenance_window',
          closureId,
        });
      }
      audit(staff, 'maintenance.scheduled', 'maintenance', closureId, `Scheduled maintenance for ${room.name}.`, {
        closureId,
        roomId: room.id,
        roomName: room.name,
        startsAt: new Date(startsAt!).toISOString(),
        endsAt: new Date(endsAt!).toISOString(),
        reason,
        cancelledBookingIds: affected.map((booking) => booking.id),
      });
    });
    res.status(201).json({ closure: toClosureDto(getClosure(closureId)!), cancelledBookings });
  });

  app.patch('/api/staff/closures/:id/revoke', (req, res) => {
    const { student: staff } = requireStaff(req);
    const id = String(req.params.id);
    inTransaction(() => {
      const existing = getClosure(id);
      if (!existing) throw new HttpError(404, 'closure_not_found', 'That maintenance window does not exist.');
      if (existing.revoked_at !== null) return;
      if (existing.ends_at <= now()) {
        throw new HttpError(409, 'closure_ended', 'That maintenance window has already ended.');
      }
      db.prepare('UPDATE room_closures SET revoked_at = ?, revoked_by = ? WHERE id = ?').run(now(), staff.id, id);
      audit(staff, 'maintenance.revoked', 'maintenance', id, `Removed the maintenance window for ${existing.room_name}.`, {
        closureId: id,
        roomId: existing.room_id,
        roomName: existing.room_name,
        startsAt: new Date(existing.starts_at).toISOString(),
        endsAt: new Date(existing.ends_at).toISOString(),
        reason: existing.reason,
      });
    });
    res.json({ closure: toClosureDto(getClosure(id)!) });
  });

  app.get('/api/staff/bookings', (req, res) => {
    requireStaff(req);
    const rows = db
      .prepare(`${BOOKING_SELECT} ORDER BY (b.status = 'cancelled') ASC, b.starts_at DESC`)
      .all() as unknown as BookingRow[];
    res.json({ bookings: rows.map(toStaffBookingDto) });
  });

  app.patch('/api/staff/bookings/:id/cancel', (req, res) => {
    const { student: staff } = requireStaff(req);
    const id = String(req.params.id);
    const body = asRecord(req.body);
    const reasonProblem = reasonIssue(body.reason);
    if (reasonProblem) {
      throw new HttpError(400, 'validation_error', reasonProblem, [{ field: 'reason', message: reasonProblem }]);
    }
    const reason = (body.reason as string).trim();
    inTransaction(() => {
      const existing = db.prepare(`${BOOKING_SELECT} WHERE b.id = ?`).get(id) as unknown as BookingRow | undefined;
      if (!existing) throw new HttpError(404, 'booking_not_found', 'That booking does not exist.');
      if (existing.status === 'cancelled') return;
      const changedAt = now();
      db.prepare(
        "UPDATE bookings SET status = 'cancelled', cancelled_at = ?, cancellation_reason = ? WHERE id = ?",
      ).run(changedAt, reason, id);
      audit(staff, 'booking.cancelled', 'booking', id, `Cancelled ${existing.student_name ?? 'student'}'s booking for ${existing.room_name}.`, {
        bookingId: id,
        roomId: existing.room_id,
        roomName: existing.room_name,
        studentId: existing.student_id,
        studentName: existing.student_name ?? '',
        startsAt: new Date(existing.starts_at).toISOString(),
        endsAt: new Date(existing.ends_at).toISOString(),
        previousStatus: 'active',
        reason,
        cause: 'staff_cancellation',
      });
    });
    const row = db.prepare(`${BOOKING_SELECT} WHERE b.id = ?`).get(id) as unknown as BookingRow;
    res.json({ booking: toStaffBookingDto(row) });
  });

  app.get('/api/staff/audit', (req, res) => {
    requireStaff(req);
    const rows = db
      .prepare('SELECT * FROM audit_events ORDER BY occurred_at DESC, rowid DESC LIMIT 100')
      .all() as unknown as AuditRow[];
    const events = rows.map((row) => ({
      id: row.id,
      occurredAt: new Date(row.occurred_at).toISOString(),
      actor: { id: row.actor_id, fullName: row.actor_name, email: row.actor_email },
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      summary: row.summary,
      details: JSON.parse(row.details) as Record<string, unknown>,
    }));
    res.json({ events });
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
    if (candidate?.message?.includes('room_maintenance')) {
      res.status(409).json({
        error: { code: 'room_maintenance', message: 'That room is closed for maintenance during the requested time.' },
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
