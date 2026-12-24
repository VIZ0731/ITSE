import { useState, type FormEvent } from 'react';
import { DateTime } from 'luxon';
import {
  api,
  ApiError,
  defaultBookingDate,
  formatOsloRange,
  OSLO_ZONE,
  osloDateTimeToIso,
  type Booking,
  type Room,
} from '../api';

interface Props {
  rooms: Room[];
  initialRoomId: string;
  onBooked: (booking: Booking) => void;
}

export function BookingForm({ rooms, initialRoomId, onBooked }: Props) {
  const [roomId, setRoomId] = useState(initialRoomId);
  const [date, setDate] = useState(defaultBookingDate());
  const [startTime, setStartTime] = useState('10:00');
  const [endTime, setEndTime] = useState('11:00');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setError('');
    setSuccess('');
    const startsAt = osloDateTimeToIso(date, startTime);
    const endsAt = osloDateTimeToIso(date, endTime);
    if (!roomId || !startsAt || !endsAt) {
      setError('Choose a room, date, start time, and end time.');
      return;
    }
    if (DateTime.fromISO(endsAt).toMillis() <= DateTime.fromISO(startsAt).toMillis()) {
      setError('The end time must be later than the start time.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await api<{ booking: Booking }>('/api/bookings', {
        method: 'POST',
        body: JSON.stringify({ roomId, startsAt, endsAt }),
      });
      setSuccess(`Booking confirmed for ${result.booking.roomName}: ${formatOsloRange(result.booking.startsAt, result.booking.endsAt)}.`);
      onBooked(result.booking);
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'booking_overlap') {
        setError('That time overlaps an existing booking. Your entries are unchanged — choose another time or room.');
      } else {
        setError(caught instanceof ApiError ? caught.message : 'Could not create the booking.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="booking-panel" aria-labelledby="booking-title">
      <div>
        <p className="eyebrow">Reserve a room</p>
        <h2 id="booking-title">Choose your time</h2>
        <p className="section-lead">All times are local Oslo time (<abbr title="Central European Time / Central European Summer Time">Europe/Oslo</abbr>).</p>
      </div>
      <form onSubmit={handleSubmit} noValidate>
        <fieldset disabled={submitting}>
          <div className="field field-full">
            <label htmlFor="booking-room">Room</label>
            <select id="booking-room" value={roomId} onChange={(event) => setRoomId(event.target.value)} required>
              {rooms.map((room) => <option key={room.id} value={room.id}>{room.name} · {room.capacity} seats</option>)}
            </select>
          </div>
          <div className="field field-wide">
            <label htmlFor="booking-date">Date</label>
            <input id="booking-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="booking-start">Start time</label>
            <input id="booking-start" type="time" step="900" value={startTime} onChange={(event) => setStartTime(event.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="booking-end">End time</label>
            <input id="booking-end" type="time" step="900" value={endTime} onChange={(event) => setEndTime(event.target.value)} required />
          </div>
        </fieldset>
        {error && <p className="form-error booking-message" role="alert">{error}</p>}
        {success && <p className="form-success booking-message" role="status">{success}</p>}
        <div className="form-actions">
          <button className="button button-primary" type="submit" disabled={submitting}>
            {submitting ? 'Reserving…' : 'Confirm booking'}
          </button>
          <p className="hint">Bookings are for one student. Overlapping active bookings in the same room are not allowed.</p>
        </div>
      </form>
    </section>
  );
}
