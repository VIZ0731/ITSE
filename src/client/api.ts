import { DateTime } from 'luxon';

export type View = 'rooms' | 'bookings' | 'help';

export interface Student {
  id: string;
  email: string;
  fullName: string;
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

export function osloDateTimeToIso(date: string, time: string): string | null {
  const value = DateTime.fromISO(`${date}T${time}`, { zone: OSLO_ZONE });
  return value.isValid ? value.toUTC().toISO() : null;
}

export function defaultBookingDate(): string {
  return DateTime.now().setZone(OSLO_ZONE).plus({ days: 1 }).toISODate() ?? '';
}
