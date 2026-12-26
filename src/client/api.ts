import { DateTime } from 'luxon';

export type View = 'rooms' | 'bookings' | 'help' | 'staff';
export type Role = 'student' | 'staff';

export interface Student {
  id: string;
  email: string;
  fullName: string;
  role: Role;
}

export interface Room {
  id: string;
  name: string;
  capacity: number;
  location: string;
  isActive: boolean;
}

export interface Booking {
  id: string;
  roomId: string;
  roomName: string;
  roomLocation: string;
  studentId: string;
  startsAt: string;
  endsAt: string;
  status: 'active' | 'cancelled';
  createdAt: string;
  cancelledAt: string | null;
  cancellationReason?: string | null;
}

export interface StaffBooking extends Booking {
  studentName: string;
  studentEmail: string;
}

export interface RoomClosure {
  id: string;
  roomId: string;
  roomName: string;
  startsAt: string;
  endsAt: string;
  reason: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  revokedAt: string | null;
}

export interface AuditEvent {
  id: string;
  occurredAt: string;
  actor: { id: string; fullName: string; email: string };
  action: string;
  entityType: 'room' | 'booking' | 'maintenance';
  entityId: string;
  summary: string;
  details: Record<string, unknown>;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set('Content-Type', 'application/json');
  let response: Response;
  try {
    response = await fetch(path, { credentials: 'same-origin', ...init, headers });
  } catch {
    throw new ApiError(0, 'network_error', 'Cannot reach the booking server. Check your connection and try again.');
  }
  if (response.status === 204) return undefined as T;
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    if (response.ok) throw new ApiError(response.status, 'invalid_response', 'The server returned an unreadable response.');
  }
  if (!response.ok) {
    const error = (payload as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(response.status, error?.code ?? 'request_failed', error?.message ?? 'The request could not be completed.');
  }
  return payload as T;
}

export const OSLO_ZONE = 'Europe/Oslo';

export function formatOslo(iso: string): string {
  return DateTime.fromISO(iso, { zone: 'utc' })
    .setZone(OSLO_ZONE)
    .setLocale('en-GB')
    .toFormat("ccc d LLL yyyy, HH:mm");
}

export function formatOsloRange(startsAt: string, endsAt: string): string {
  const start = DateTime.fromISO(startsAt, { zone: 'utc' }).setZone(OSLO_ZONE);
  const end = DateTime.fromISO(endsAt, { zone: 'utc' }).setZone(OSLO_ZONE);
  if (start.isValid && end.isValid && start.hasSame(end, 'day')) {
    return `${formatOslo(startsAt)} – ${end.toFormat('HH:mm')}`;
  }
  return `${formatOslo(startsAt)} – ${formatOslo(endsAt)}`;
}

export type OsloDateTimeResolution =
  | { ok: true; iso: string; occurrence: 'unique' | 'earlier' }
  | { ok: false; reason: 'missing' | 'invalid' | 'nonexistent' };

const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_SHAPE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function resolveOsloDateTime(date: string, time: string): OsloDateTimeResolution {
  if (!date || !time) return { ok: false, reason: 'missing' };
  if (!DATE_SHAPE.test(date) || !TIME_SHAPE.test(time)) return { ok: false, reason: 'invalid' };
  const value = DateTime.fromISO(`${date}T${time}`, { zone: OSLO_ZONE });
  if (!value.isValid) return { ok: false, reason: 'invalid' };
  if (value.toFormat('yyyy-MM-dd') !== date || value.toFormat('HH:mm') !== time) {
    return { ok: false, reason: 'nonexistent' };
  }
  const occurrences = value.getPossibleOffsets().sort((a, b) => a.toMillis() - b.toMillis());
  const earlier = occurrences.length > 1 ? occurrences[0] : undefined;
  const iso = (earlier ?? value).toUTC().toISO();
  if (!iso) return { ok: false, reason: 'invalid' };
  return { ok: true, iso, occurrence: earlier ? 'earlier' : 'unique' };
}

export function osloDateTimeToIso(date: string, time: string): string | null {
  const resolved = resolveOsloDateTime(date, time);
  return resolved.ok ? resolved.iso : null;
}

export function defaultBookingDate(): string {
  return DateTime.now().setZone(OSLO_ZONE).plus({ days: 1 }).toISODate() ?? '';
}
