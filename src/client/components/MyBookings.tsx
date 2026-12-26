import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, formatOsloRange, type Booking } from '../api';

interface Props {
  refreshKey: number;
}

export function MyBookings({ refreshKey }: Props) {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await api<{ bookings: Booking[] }>('/api/bookings/me');
      setBookings(result.bookings);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not load your bookings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function cancelBooking(id: string) {
    if (cancellingId) return;
    setCancellingId(id);
    setError('');
    try {
      const result = await api<{ booking: Booking }>(`/api/bookings/${id}/cancel`, { method: 'PATCH' });
      setBookings((current) => current.map((booking) => (booking.id === id ? result.booking : booking)));
      setConfirmingId(null);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not cancel this booking.');
    } finally {
      setCancellingId(null);
    }
  }

  return (
    <section aria-labelledby="my-bookings-title">
      <div className="section-heading-row">
        <div>
          <h2 id="my-bookings-title">My bookings</h2>
          <p className="section-lead">Reservations made with your account.</p>
        </div>
        <button className="button button-secondary" type="button" onClick={() => void load()} disabled={loading || cancellingId !== null}>Refresh</button>
      </div>
      {error && <p className="form-error booking-message" role="alert">{error}</p>}
      {loading && (
        <div className="state-panel" role="status">
          <span className="spinner" aria-hidden="true" />
          <p>Loading your bookings…</p>
        </div>
      )}
      {!loading && !error && bookings.length === 0 && (
        <div className="state-panel">
          <h3>No bookings yet</h3>
          <p>Choose a room from the Rooms page to reserve your first study session.</p>
        </div>
      )}
      {!loading && bookings.length > 0 && (
        <ul className="booking-list" aria-label="Your bookings">
          {bookings.map((booking) => (
            <li className={'booking-item booking-' + booking.status} key={booking.id}>
              <div className="booking-main">
                <div className="booking-title-row">
                  <h3>{booking.roomName}</h3>
                  <span className={'status-badge status-' + booking.status}>{booking.status === 'active' ? 'Active' : 'Cancelled'}</span>
                </div>
                <p className="booking-when">
                  {formatOsloRange(booking.startsAt, booking.endsAt)}
                </p>
                <p className="room-location">{booking.roomLocation} (Europe/Oslo)</p>
                {booking.status === 'cancelled' && booking.cancellationReason && (
                  <p className="cancellation-reason">Cancelled by staff: {booking.cancellationReason}</p>
                )}
              </div>
              {booking.status === 'active' && (
                <div className="booking-action">
                  {confirmingId === booking.id ? (
                    <div className="confirm-box" role="group" aria-label={`Confirm cancellation of ${booking.roomName}`}>
                      <p>Cancel this booking? The time slot will be released.</p>
                      <div className="confirm-actions">
                        <button className="button button-danger" type="button" disabled={cancellingId !== null} onClick={() => void cancelBooking(booking.id)}>
                          {cancellingId === booking.id ? 'Cancelling…' : 'Confirm cancellation'}
                        </button>
                        <button className="button button-ghost" type="button" disabled={cancellingId !== null} onClick={() => setConfirmingId(null)}>Keep booking</button>
                      </div>
                    </div>
                  ) : (
                    <button className="button button-ghost-danger" type="button" onClick={() => setConfirmingId(booking.id)}>Cancel booking</button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
