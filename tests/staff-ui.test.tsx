// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StaffWorkspace } from '../src/client/components/StaffWorkspace';
import type { AuditEvent, Room, RoomClosure, StaffBooking } from '../src/client/api';

const FJORD: Room = { id: 'room-fjord', name: 'Fjord Study Room', capacity: 4, location: 'Demo library, floor 1', isActive: true };
const BIRCH: Room = { id: 'room-birch', name: 'Birch Group Room', capacity: 6, location: 'Demo library, floor 2', isActive: true };
const AURORA: Room = { id: 'room-aurora', name: 'Aurora Meeting Room', capacity: 8, location: 'Demo centre, floor 1', isActive: true };
const ARCHIVE: Room = { id: 'room-archive', name: 'Archive Room', capacity: 2, location: 'Basement', isActive: false };
const AT = '2030-03-16T09:00:00.000Z';
const STAFF = { id: 'staff-morgan', email: 'staff@demo.itse.test', fullName: 'Morgan Staff' };

function respond(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

function booking(id: string, room: Room, student: string): StaffBooking {
  return {
    id,
    roomId: room.id,
    roomName: room.name,
    roomLocation: room.location,
    studentId: `student-${student}`,
    studentName: `${student} Demo`,
    studentEmail: `${student.toLowerCase()}@demo.itse.test`,
    startsAt: AT,
    endsAt: '2030-03-16T10:00:00.000Z',
    status: 'active',
    createdAt: AT,
    cancelledAt: null,
    cancellationReason: null,
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('staff workspace rendered workflows', () => {
  it('adds a room, takes another offline, schedules maintenance, cancels with a reason, and shows audit entries', async () => {
    const user = userEvent.setup();
    let rooms = [FJORD, BIRCH, AURORA, ARCHIVE];
    let closures: RoomClosure[] = [];
    let events: AuditEvent[] = [];
    let bookings = [booking('book-fjord', FJORD, 'Alice'), booking('book-birch', BIRCH, 'Bob'), booking('book-birch-2', BIRCH, 'Alice'), booking('book-aurora', AURORA, 'Alice')];
    const requests: Array<{ path: string; method: string; body: unknown }> = [];

    const record = (action: string, entityType: AuditEvent['entityType'], summary: string) => {
      events = [{
        id: `event-${events.length + 1}`,
        occurredAt: AT,
        actor: STAFF,
        action,
        entityType,
        entityId: 'entity',
        summary,
        details: {},
      }, ...events];
    };

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ path, method, body });

      if (path === '/api/staff/rooms' && method === 'GET') return respond({ rooms });
      if (path === '/api/staff/rooms' && method === 'POST') {
        const room: Room = { id: 'room-cedar', ...body, isActive: true };
        rooms = [...rooms, room];
        record('room.created', 'room', `Created room ${room.name}.`);
        return respond({ room }, 201);
      }
      const statusMatch = path.match(/^\/api\/staff\/rooms\/([^/]+)\/status$/);
      if (statusMatch && method === 'PATCH') {
        const id = statusMatch[1];
        rooms = rooms.map((room) => room.id === id ? { ...room, isActive: body.isActive } : room);
        const affected = bookings.filter((row) => row.roomId === id && row.status === 'active');
        if (body.isActive === false) {
          bookings = bookings.map((row) => row.roomId === id && row.status === 'active' ? {
            ...row, status: 'cancelled', cancelledAt: AT, cancellationReason: 'Room taken offline by staff.',
          } : row);
          record('room.status_changed', 'room', `Took ${rooms.find((room) => room.id === id)?.name} offline.`);
          for (const row of affected) record('booking.cancelled', 'booking', `Cancelled reservation for ${row.studentName}.`);
        } else {
          record('room.status_changed', 'room', `Restored ${rooms.find((room) => room.id === id)?.name}.`);
        }
        return respond({ room: rooms.find((room) => room.id === id), cancelledBookings: body.isActive ? 0 : affected.length });
      }
      if (path === '/api/staff/closures' && method === 'GET') return respond({ closures });
      if (path === '/api/staff/closures' && method === 'POST') {
        const room = rooms.find((item) => item.id === body.roomId)!;
        const closure: RoomClosure = {
          id: 'closure-1', roomId: room.id, roomName: room.name, startsAt: body.startsAt, endsAt: body.endsAt,
          reason: body.reason, createdBy: STAFF.id, createdByName: STAFF.fullName, createdAt: AT, revokedAt: null,
        };
        closures = [closure];
        const affected = bookings.filter((row) => row.roomId === room.id && row.status === 'active' && Date.parse(row.startsAt) < Date.parse(body.endsAt) && Date.parse(row.endsAt) > Date.parse(body.startsAt));
        bookings = bookings.map((row) => affected.some((item) => item.id === row.id) ? {
          ...row, status: 'cancelled', cancelledAt: AT, cancellationReason: body.reason,
        } : row);
        record('maintenance.scheduled', 'maintenance', `Scheduled maintenance for ${room.name}.`);
        for (const row of affected) record('booking.cancelled', 'booking', `Cancelled reservation for ${row.studentName}.`);
        return respond({ closure, cancelledBookings: affected.length }, 201);
      }
      if (path === '/api/staff/bookings' && method === 'GET') return respond({ bookings });
      if (path === '/api/staff/bookings/book-aurora/cancel' && method === 'PATCH') {
        bookings = bookings.map((row) => row.id === 'book-aurora' ? { ...row, status: 'cancelled', cancelledAt: AT, cancellationReason: body.reason } : row);
        record('booking.cancelled', 'booking', `Cancelled reservation for Alice Demo.`);
        return respond({ booking: bookings.find((row) => row.id === 'book-aurora') });
      }
      if (path === '/api/staff/audit' && method === 'GET') return respond({ events });
      return respond({ error: { code: 'not_found', message: 'Unexpected ' + method + ' ' + path } }, 404);
    }));

    render(<StaffWorkspace />);
    expect(await screen.findByRole('heading', { name: 'Staff workspace' })).toBeInTheDocument();
    expect(await screen.findByRole('list', { name: 'All rooms' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Rooms/ })).toHaveAttribute('aria-selected', 'true');

    await user.type(screen.getByLabelText('Room name'), 'Cedar Seminar Room');
    await user.clear(screen.getByLabelText('Capacity'));
    await user.type(screen.getByLabelText('Capacity'), '12');
    await user.type(screen.getByLabelText('Location'), 'Demo library, room 204');
    await user.click(screen.getByRole('button', { name: 'Add room' }));
    expect(await screen.findByText('Cedar Seminar Room is now listed for booking.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Cedar Seminar Room' })).toBeInTheDocument();
    expect(requests.find((item) => item.method === 'POST' && item.path === '/api/staff/rooms')?.body).toEqual({ name: 'Cedar Seminar Room', capacity: 12, location: 'Demo library, room 204' });

    const roomsList = screen.getByRole('list', { name: 'All rooms' });
    const fjordRow = within(roomsList).getAllByRole('listitem').find((item) => item.textContent?.includes('Fjord Study Room'))!;
    await user.click(within(fjordRow).getByRole('button', { name: 'Take offline' }));
    expect(within(fjordRow).getByRole('group').textContent).toContain('Previously cancelled history is not restored later.');
    await user.click(within(fjordRow).getByRole('button', { name: 'Confirm take offline' }));
    expect(await screen.findByText(/Fjord Study Room taken offline\. 1 upcoming reservation was cancelled/)).toBeInTheDocument();
    await user.click(within(fjordRow).getByRole('button', { name: 'Restore to catalogue' }));
    expect(await screen.findByText('Fjord Study Room is back in the student catalogue.')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Maintenance/ }));
    await user.selectOptions(screen.getByLabelText('Maintenance room'), BIRCH.id);
    fireEvent.change(screen.getByLabelText('Maintenance date'), { target: { value: '2030-03-31' } });
    fireEvent.change(screen.getByLabelText('Maintenance start'), { target: { value: '02:30' } });
    fireEvent.change(screen.getByLabelText('Maintenance end'), { target: { value: '03:30' } });
    await user.type(screen.getByLabelText('Maintenance reason'), 'Projector replacement');
    const beforeGap = requests.length;
    await user.click(screen.getByRole('button', { name: 'Schedule maintenance' }));
    expect(await screen.findByText(/does not exist in Europe\/Oslo/)).toBeInTheDocument();
    expect(requests.length).toBe(beforeGap);

    fireEvent.change(screen.getByLabelText('Maintenance date'), { target: { value: '2030-03-16' } });
    fireEvent.change(screen.getByLabelText('Maintenance start'), { target: { value: '10:00' } });
    fireEvent.change(screen.getByLabelText('Maintenance end'), { target: { value: '11:00' } });
    await user.click(screen.getByRole('button', { name: 'Schedule maintenance' }));
    expect(await screen.findByText(/Maintenance scheduled for Birch Group Room\. 2 overlapping reservations were cancelled automatically\./)).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Maintenance windows' })).toHaveTextContent('Reason: Projector replacement');

    await user.click(screen.getByRole('tab', { name: /Reservations/ }));
    expect(await screen.findByRole('list', { name: 'All reservations' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Filter reservations'), { target: { value: 'active' } });
    await user.click(screen.getByRole('button', { name: 'Cancel reservation' }));
    await user.type(screen.getByLabelText(/^Reason for Alice Demo/), 'Room needed for an exam');
    await user.click(screen.getByRole('button', { name: 'Confirm staff cancellation' }));
    expect(await screen.findByText(/Booking for Alice Demo cancelled\. The reason will appear/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Filter reservations'), { target: { value: 'all' } });
    await waitFor(() => expect(screen.getByRole('list', { name: 'All reservations' })).toHaveTextContent('Staff reason: Projector replacement'));
    expect(screen.getByRole('list', { name: 'All reservations' })).toHaveTextContent('Staff reason: Room needed for an exam');

    await user.click(screen.getByRole('tab', { name: /Audit log/ }));
    expect(await screen.findByRole('list', { name: 'Audit log entries' })).toHaveTextContent('Cancelled reservation for Alice Demo.');
    expect(screen.getByRole('list', { name: 'Audit log entries' })).toHaveTextContent('Maintenance scheduled');
    fireEvent.change(screen.getByLabelText('Filter audit events'), { target: { value: 'room' } });
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(requests.some((item) => item.path === '/api/staff/bookings/book-aurora/cancel' && item.method === 'PATCH')).toBe(true);
  });
});
