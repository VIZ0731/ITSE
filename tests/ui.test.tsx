// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../src/client/App';
import { RoomCatalogue } from '../src/client/components/RoomCatalogue';
import type { Booking, Room, Student } from '../src/client/api';

const ALICE: Student = { id: 'student-alice', email: 'alice@demo.itse.test', fullName: 'Alice Andersen', role: 'student' };
const ROOM: Room = {
  id: 'room-fjord',
  name: 'Fjord Study Room',
  capacity: 4,
  location: 'Demo library · first floor',
  isActive: true,
};
const BIRCH: Room = {
  id: 'room-birch',
  name: 'Birch Group Room',
  capacity: 6,
  location: 'Demo library · second floor',
  isActive: true,
};
const CREATED_AT = '2030-01-15T08:00:00.000Z';

function respond(data: unknown, status = 200) {
  return new Response(status === 204 ? null : JSON.stringify(data), {
    status,
    headers: status === 204 ? undefined : { 'Content-Type': 'application/json' },
  });
}

function failure(code: string, message: string, status: number) {
  return respond({ error: { code, message } }, status);
}

type Handler = (path: string, init: RequestInit) => Response | Promise<Response>;

function installFetch(handler: Handler) {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
    return handler(path, init ?? {});
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('RoomCatalogue states and accessibility', () => {
  it('renders loading, error with retry, empty, and room cards as distinct states', async () => {
    const retry = vi.fn();
    const select = vi.fn();
    const { rerender } = render(
      <RoomCatalogue rooms={[]} loading error="" selectedRoomId={null} onRetry={retry} onSelect={select} />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Loading rooms…');

    rerender(
      <RoomCatalogue rooms={[]} loading={false} error="The service is taking a break." selectedRoomId={null} onRetry={retry} onSelect={select} />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Rooms are unavailable');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledOnce();

    rerender(<RoomCatalogue rooms={[]} loading={false} error="" selectedRoomId={null} onRetry={retry} onSelect={select} />);
    expect(screen.getByText('No rooms are open right now')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Reserve / })).not.toBeInTheDocument();

    rerender(<RoomCatalogue rooms={[ROOM, BIRCH]} loading={false} error="" selectedRoomId={ROOM.id} onRetry={retry} onSelect={select} />);
    expect(screen.getByRole('heading', { level: 3, name: 'Fjord Study Room' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Birch Group Room' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reserve Birch Group Room' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Reserve Fjord Study Room' })).toHaveTextContent('Selected for booking');
    await userEvent.click(screen.getByRole('button', { name: 'Reserve Birch Group Room' }));
    expect(select).toHaveBeenCalledWith(BIRCH.id);
  });
});

describe('browser workflows against a mocked API', () => {
  it('signs in with demo credentials, shows a recoverable error, and signs out', async () => {
    let signedIn = false;
    const fetchMock = installFetch((path, init) => {
      if (path === '/api/auth/me') {
        return signedIn ? respond({ student: ALICE }) : failure('unauthenticated', 'Sign in to continue.', 401);
      }
      if (path === '/api/auth/login') {
        const body = JSON.parse(String(init.body));
        if (body.email === ALICE.email && body.password === 'DemoPass123!') {
          signedIn = true;
          return respond({ student: ALICE });
        }
        return failure('invalid_credentials', 'Email or password is incorrect.', 401);
      }
      if (path === '/api/auth/logout' && signedIn) {
        signedIn = false;
        return respond(null, 204);
      }
      if (path === '/api/rooms' && signedIn) return respond({ rooms: [ROOM, BIRCH] });
      return failure('not_found', 'Unexpected test request: ' + path, 404);
    });
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAttribute('type', 'email');
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
    await user.type(screen.getByLabelText('Email'), ALICE.email);
    await user.type(screen.getByLabelText('Password'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect.');
    expect(screen.getByLabelText('Email')).toHaveValue(ALICE.email);

    await user.clear(screen.getByLabelText('Password'));
    await user.type(screen.getByLabelText('Password'), 'DemoPass123!');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Available study rooms' })).toBeInTheDocument();
    expect(screen.getByText('Alice Andersen')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Fjord Study Room' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', expect.objectContaining({ method: 'POST' }));
  });

  it('prevents an invalid local time range and preserves form values after a 409 conflict', async () => {
    let postCount = 0;
    let postedBody: unknown;
    installFetch((path, init) => {
      if (path === '/api/auth/me') return respond({ student: ALICE });
      if (path === '/api/rooms') return respond({ rooms: [ROOM, BIRCH] });
      if (path === '/api/bookings' && init.method === 'POST') {
        postCount += 1;
        postedBody = JSON.parse(String(init.body));
        return failure('booking_overlap', 'This room is already reserved for part of that time.', 409);
      }
      return failure('not_found', 'Unexpected test request: ' + path, 404);
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Reserve Fjord Study Room' }));
    expect(screen.getByRole('heading', { name: 'Choose your time' })).toBeInTheDocument();
    const date = screen.getByLabelText('Date');
    const start = screen.getByLabelText('Start time');
    const end = screen.getByLabelText('End time');
    const room = screen.getByLabelText('Room');
    fireEvent.change(date, { target: { value: '2030-01-20' } });
    fireEvent.change(start, { target: { value: '10:00' } });
    fireEvent.change(end, { target: { value: '09:00' } });
    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));
    expect(screen.getByRole('alert')).toHaveTextContent('The end time must be later than the start time.');
    expect(postCount).toBe(0);

    fireEvent.change(end, { target: { value: '11:00' } });
    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That time overlaps an existing booking. Your entries are unchanged');
    expect(postCount).toBe(1);
    expect(postedBody).toEqual({
      roomId: ROOM.id,
      startsAt: '2030-01-20T09:00:00.000Z',
      endsAt: '2030-01-20T10:00:00.000Z',
    });
    expect(room).toHaveValue(ROOM.id);
    expect(date).toHaveValue('2030-01-20');
    expect(start).toHaveValue('10:00');
    expect(end).toHaveValue('11:00');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeEnabled();
  });

  it('rejects a nonexistent Oslo spring time before sending a booking', async () => {
    let postCount = 0;
    installFetch((path, init) => {
      if (path === '/api/auth/me') return respond({ student: ALICE });
      if (path === '/api/rooms') return respond({ rooms: [ROOM] });
      if (path === '/api/bookings' && init.method === 'POST') {
        postCount += 1;
        return failure('unexpected_request', 'The form should not submit a gap time.', 500);
      }
      return failure('not_found', 'Unexpected test request: ' + path, 404);
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Reserve Fjord Study Room' }));
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2030-03-31' } });
    fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '02:30' } });
    fireEvent.change(screen.getByLabelText('End time'), { target: { value: '03:30' } });
    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Europe/Oslo clocks skip from 02:00 to 03:00 on 2030-03-31. 02:30 does not exist that day');
    expect(postCount).toBe(0);
    expect(screen.getByLabelText('Date')).toHaveValue('2030-03-31');
    expect(screen.getByLabelText('Start time')).toHaveValue('02:30');
    expect(screen.getByLabelText('End time')).toHaveValue('03:30');
  });

  it('books the earlier occurrence of a repeated Oslo autumn time and explains the choice', async () => {
    let postedBody: unknown;
    installFetch((path, init) => {
      if (path === '/api/auth/me') return respond({ student: ALICE });
      if (path === '/api/rooms') return respond({ rooms: [ROOM] });
      if (path === '/api/bookings' && init.method === 'POST') {
        const body = JSON.parse(String(init.body));
        postedBody = body;
        return respond(
          {
            booking: {
              id: 'booking-repeated-hour',
              roomId: ROOM.id,
              roomName: ROOM.name,
              roomLocation: ROOM.location,
              studentId: ALICE.id,
              startsAt: body.startsAt,
              endsAt: body.endsAt,
              status: 'active',
              createdAt: CREATED_AT,
              cancelledAt: null,
            },
          },
          201,
        );
      }
      return failure('not_found', 'Unexpected test request: ' + path, 404);
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Reserve Fjord Study Room' }));
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2030-10-27' } });
    fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '02:30' } });
    fireEvent.change(screen.getByLabelText('End time'), { target: { value: '03:30' } });
    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Booking confirmed for Fjord Study Room');
    expect(screen.getByRole('status')).toHaveTextContent('Europe/Oslo clocks go back on this date; the earlier occurrence (UTC+02:00) was used');
    expect(postedBody).toEqual({
      roomId: ROOM.id,
      startsAt: '2030-10-27T00:30:00.000Z',
      endsAt: '2030-10-27T02:30:00.000Z',
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('disables the form while a reservation is pending', async () => {
    let release: ((value: Response) => void) | undefined;
    let postStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      postStarted = resolve;
    });
    installFetch((path, init) => {
      if (path === '/api/auth/me') return respond({ student: ALICE });
      if (path === '/api/rooms') return respond({ rooms: [ROOM] });
      if (path === '/api/bookings' && init.method === 'POST') {
        return new Promise<Response>((resolve) => {
          release = resolve;
          postStarted?.();
        });
      }
      return failure('not_found', 'Unexpected test request: ' + path, 404);
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Reserve Fjord Study Room' }));
    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));
    await started;
    expect(screen.getByRole('button', { name: 'Reserving…' })).toBeDisabled();
    expect(screen.getByLabelText('Room')).toBeDisabled();
    expect(screen.getByLabelText('Date')).toBeDisabled();
    release?.(
      respond(
        {
          booking: {
            id: 'booking-pending',
            roomId: ROOM.id,
            roomName: ROOM.name,
            roomLocation: ROOM.location,
            studentId: ALICE.id,
            startsAt: '2030-01-20T09:00:00.000Z',
            endsAt: '2030-01-20T10:00:00.000Z',
            status: 'active',
            createdAt: CREATED_AT,
            cancelledAt: null,
          },
        },
        201,
      ),
    );
    expect(await screen.findByText(/Booking confirmed for Fjord Study Room/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeEnabled();
  });

  it('creates a booking, shows it only after visiting My bookings, confirms cancellation, and keeps history', async () => {
    const bookings: Booking[] = [];
    const patchCalls: string[] = [];
    installFetch((path, init) => {
      if (path === '/api/auth/me') return respond({ student: ALICE });
      if (path === '/api/rooms') return respond({ rooms: [ROOM, BIRCH] });
      if (path === '/api/bookings' && init.method === 'POST') {
        const body = JSON.parse(String(init.body));
        const room = [ROOM, BIRCH].find((item) => item.id === body.roomId)!;
        const created: Booking = {
          id: 'booking-created',
          roomId: room.id,
          roomName: room.name,
          roomLocation: room.location,
          studentId: ALICE.id,
          startsAt: body.startsAt,
          endsAt: body.endsAt,
          status: 'active',
          createdAt: CREATED_AT,
          cancelledAt: null,
        };
        bookings.push(created);
        return respond({ booking: created }, 201);
      }
      if (path === '/api/bookings/me' && (!init.method || init.method === 'GET')) {
        return respond({ bookings: bookings.map((booking) => ({ ...booking })) });
      }
      if (path === '/api/bookings/booking-created/cancel' && init.method === 'PATCH') {
        patchCalls.push(path);
        const target = bookings[0];
        if (!target) return failure('booking_not_found', 'Booking not found.', 404);
        target.status = 'cancelled';
        target.cancelledAt = '2030-01-15T08:30:00.000Z';
        return respond({ booking: { ...target } });
      }
      return failure('not_found', 'Unexpected test request: ' + path, 404);
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Reserve Fjord Study Room' }));
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2030-01-20' } });
    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));
    expect(await screen.findByText(/Booking confirmed for Fjord Study Room/)).toBeInTheDocument();
    expect(bookings).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'My bookings' }));
    const list = await screen.findByRole('list', { name: 'Your bookings' });
    expect(list).toHaveTextContent('Fjord Study Room');
    expect(list).toHaveTextContent('Active');
    expect(list).toHaveTextContent('Sun 20 Jan 2030, 10:00 – 11:00');

    await user.click(screen.getByRole('button', { name: 'Cancel booking' }));
    const confirmation = screen.getByRole('group', { name: 'Confirm cancellation of Fjord Study Room' });
    expect(confirmation).toHaveTextContent('The time slot will be released.');
    expect(patchCalls).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Keep booking' }));
    expect(screen.queryByRole('group', { name: /Confirm cancellation/ })).not.toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(patchCalls).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Cancel booking' }));
    await user.click(screen.getByRole('button', { name: 'Confirm cancellation' }));
    await waitFor(() => expect(screen.getByText('Cancelled')).toBeInTheDocument());
    expect(patchCalls).toEqual(['/api/bookings/booking-created/cancel']);
    expect(screen.getByRole('list', { name: 'Your bookings' })).toHaveTextContent('Fjord Study Room');
    expect(screen.queryByRole('button', { name: 'Cancel booking' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.getByText('Cancelled')).toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
