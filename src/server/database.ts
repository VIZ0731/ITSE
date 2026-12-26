import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const DEMO_PASSWORD = 'DemoPass123!';
export const DEMO_STUDENTS = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'alice@demo.itse.test',
    fullName: 'Alice Demo',
    role: 'student',
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    email: 'bob@demo.itse.test',
    fullName: 'Bob Demo',
    role: 'student',
  },
] as const;
export const DEMO_STAFF = {
  id: '33333333-3333-4333-8333-333333333333',
  email: 'staff@demo.itse.test',
  fullName: 'Morgan Staff',
  role: 'staff',
} as const;

export const DEMO_ROOMS = [
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    name: 'Fjord Study Room',
    capacity: 4,
    location: 'Demo library, floor 1',
    isActive: true,
  },
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
    name: 'Birch Group Room',
    capacity: 6,
    location: 'Demo library, floor 2',
    isActive: true,
  },
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
    name: 'Aurora Meeting Room',
    capacity: 8,
    location: 'Demo student centre, floor 1',
    isActive: true,
  },
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
    name: 'Closed Archive Room',
    capacity: 2,
    location: 'Demo basement',
    isActive: false,
  },
] as const;

export type BookingStatus = 'active' | 'cancelled';
export type UserRole = 'student' | 'staff';

export interface Student {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
}

export interface Room {
  id: string;
  name: string;
  capacity: number;
  location: string;
  isActive: boolean;
}

export interface BookingRow {
  id: string;
  room_id: string;
  room_name: string;
  room_location: string;
  student_id: string;
  starts_at: number;
  ends_at: number;
  status: BookingStatus;
  created_at: number;
  cancelled_at: number | null;
  cancellation_reason: string | null;
  student_name?: string;
  student_email?: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'staff'))
);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  location TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  created_at INTEGER NOT NULL,
  cancelled_at INTEGER,
  cancellation_reason TEXT,
  CHECK (ends_at > starts_at),
  CHECK (
    (status = 'active' AND cancelled_at IS NULL) OR
    (status = 'cancelled' AND cancelled_at IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS room_closures (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 2 AND 200),
  created_by TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER,
  revoked_by TEXT REFERENCES students(id) ON DELETE RESTRICT,
  CHECK (ends_at > starts_at),
  CHECK (
    (revoked_at IS NULL AND revoked_by IS NULL) OR
    (revoked_at IS NOT NULL AND revoked_by IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  occurred_at INTEGER NOT NULL,
  actor_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  actor_name TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('room', 'booking', 'maintenance')),
  entity_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details))
);

CREATE INDEX IF NOT EXISTS idx_bookings_room_status_time
  ON bookings(room_id, status, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_bookings_student_start
  ON bookings(student_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_rooms_name_nocase ON rooms(name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_closures_room_time
  ON room_closures(room_id, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_events(occurred_at);

CREATE TRIGGER IF NOT EXISTS bookings_no_overlap_insert
BEFORE INSERT ON bookings
WHEN NEW.status = 'active' AND EXISTS (
  SELECT 1 FROM bookings AS existing
  WHERE existing.room_id = NEW.room_id
    AND existing.status = 'active'
    AND existing.starts_at < NEW.ends_at
    AND existing.ends_at > NEW.starts_at
)
BEGIN
  SELECT RAISE(ABORT, 'booking_overlap');
END;

CREATE TRIGGER IF NOT EXISTS bookings_no_overlap_update
BEFORE UPDATE OF room_id, starts_at, ends_at, status ON bookings
WHEN NEW.status = 'active' AND EXISTS (
  SELECT 1 FROM bookings AS existing
  WHERE existing.room_id = NEW.room_id
    AND existing.id <> NEW.id
    AND existing.status = 'active'
    AND existing.starts_at < NEW.ends_at
    AND existing.ends_at > NEW.starts_at
)
BEGIN
  SELECT RAISE(ABORT, 'booking_overlap');
END;

CREATE TRIGGER IF NOT EXISTS bookings_no_closure_insert
BEFORE INSERT ON bookings
WHEN NEW.status = 'active' AND EXISTS (
  SELECT 1 FROM room_closures AS closure
  WHERE closure.room_id = NEW.room_id
    AND closure.revoked_at IS NULL
    AND closure.starts_at < NEW.ends_at
    AND closure.ends_at > NEW.starts_at
)
BEGIN
  SELECT RAISE(ABORT, 'room_maintenance');
END;

CREATE TRIGGER IF NOT EXISTS bookings_no_closure_update
BEFORE UPDATE OF room_id, starts_at, ends_at, status ON bookings
WHEN NEW.status = 'active' AND EXISTS (
  SELECT 1 FROM room_closures AS closure
  WHERE closure.room_id = NEW.room_id
    AND closure.revoked_at IS NULL
    AND closure.starts_at < NEW.ends_at
    AND closure.ends_at > NEW.starts_at
)
BEGIN
  SELECT RAISE(ABORT, 'room_maintenance');
END;

CREATE TRIGGER IF NOT EXISTS audit_events_no_update
BEFORE UPDATE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'audit_immutable');
END;

CREATE TRIGGER IF NOT EXISTS audit_events_no_delete
BEFORE DELETE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'audit_immutable');
END;
`;

export function hashPassword(password: string, salt = randomBytes(16)): string {
  const derived = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const candidate = scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function openDatabase(filename: string): DatabaseSync {
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  if (filename !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  migrateExistingDatabase(db);
  seedDemoData(db);
  return db;
}

function migrateExistingDatabase(db: DatabaseSync): void {
  const studentColumns = db.prepare('PRAGMA table_info(students)').all() as Array<{ name: string }>;
  if (!studentColumns.some((column) => column.name === 'role')) {
    db.exec("ALTER TABLE students ADD COLUMN role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'staff'))");
  }
  const bookingColumns = db.prepare('PRAGMA table_info(bookings)').all() as Array<{ name: string }>;
  if (!bookingColumns.some((column) => column.name === 'cancellation_reason')) {
    db.exec('ALTER TABLE bookings ADD COLUMN cancellation_reason TEXT');
  }
}

function seedDemoData(db: DatabaseSync): void {
  const studentCount = (db.prepare('SELECT COUNT(*) AS count FROM students').get() as { count: number }).count;
  const roomCount = (db.prepare('SELECT COUNT(*) AS count FROM rooms').get() as { count: number }).count;
  if (studentCount === 0) {
    const insert = db.prepare(
      'INSERT INTO students (id, email, full_name, password_hash, role) VALUES (?, ?, ?, ?, ?)',
    );
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const account of [...DEMO_STUDENTS, DEMO_STAFF]) {
        insert.run(account.id, account.email, account.fullName, hashPassword(DEMO_PASSWORD), account.role);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  const existingStaff = db
    .prepare('SELECT id FROM students WHERE id = ? OR lower(email) = lower(?)')
    .get(DEMO_STAFF.id, DEMO_STAFF.email);
  if (!existingStaff) {
    db.prepare(
      'INSERT INTO students (id, email, full_name, password_hash, role) VALUES (?, ?, ?, ?, ?)',
    ).run(DEMO_STAFF.id, DEMO_STAFF.email, DEMO_STAFF.fullName, hashPassword(DEMO_PASSWORD), DEMO_STAFF.role);
  }
  if (roomCount === 0) {
    const insert = db.prepare(
      'INSERT INTO rooms (id, name, capacity, location, is_active) VALUES (?, ?, ?, ?, ?)',
    );
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const room of DEMO_ROOMS) {
        insert.run(room.id, room.name, room.capacity, room.location, room.isActive ? 1 : 0);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}

export function findStudentByCredentials(
  db: DatabaseSync,
  email: string,
  password: string,
): Student | undefined {
  const row = db
    .prepare('SELECT id, email, full_name, password_hash, role FROM students WHERE email = ?')
    .get(email.trim().toLowerCase()) as (StudentRow & { password_hash: string }) | undefined;
  if (!row || !verifyPassword(password, row.password_hash)) return undefined;
  return { id: row.id, email: row.email, fullName: row.full_name, role: row.role };
}

interface StudentRow {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
}

export function createSession(
  db: DatabaseSync,
  studentId: string,
  ttlMs: number,
  now: number,
): string {
  const token = randomBytes(32).toString('hex');
  deleteExpiredSessions(db, now);
  db.prepare('INSERT INTO sessions (token_hash, student_id, expires_at) VALUES (?, ?, ?)').run(
    hashToken(token),
    studentId,
    now + ttlMs,
  );
  return token;
}

export function findStudentBySession(
  db: DatabaseSync,
  token: string,
  now: number,
): Student | undefined {
  deleteExpiredSessions(db, now);
  const row = db
    .prepare(
      `SELECT s.id, s.email, s.full_name, s.role
       FROM sessions AS session
       JOIN students AS s ON s.id = session.student_id
       WHERE session.token_hash = ? AND session.expires_at > ?`,
    )
    .get(hashToken(token), now) as StudentRow | undefined;
  return row ? { id: row.id, email: row.email, fullName: row.full_name, role: row.role } : undefined;
}

export function deleteExpiredSessions(db: DatabaseSync, now: number): number {
  const result = db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
  return Number(result.changes);
}

export function deleteSession(db: DatabaseSync, token: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}
