import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  api,
  ApiError,
  defaultBookingDate,
  formatOsloRange,
  resolveOsloDateTime,
  type AuditEvent,
  type Booking,
  type Room,
  type RoomClosure,
  type StaffBooking,
} from '../api';

type StaffTab = 'rooms' | 'maintenance' | 'bookings' | 'audit';
type BookingFilter = 'all' | 'active' | 'cancelled';
type AuditFilter = 'all' | 'room' | 'maintenance' | 'booking';
type Notice = { kind: 'success' | 'error'; message: string };

const TABS: Array<{ id: StaffTab; label: string }> = [
  { id: 'rooms', label: 'Rooms' },
  { id: 'maintenance', label: 'Maintenance' },
  { id: 'bookings', label: 'Reservations' },
  { id: 'audit', label: 'Audit log' },
];

const ACTION_LABELS: Record<string, string> = {
  'room.created': 'Room created',
  'room.updated': 'Room details updated',
  'room.status_changed': 'Room availability changed',
  'booking.cancelled': 'Reservation cancelled',
  'maintenance.scheduled': 'Maintenance scheduled',
  'maintenance.revoked': 'Maintenance removed',
};

function errorMessage(caught: unknown, fallback: string): string {
  return caught instanceof ApiError ? caught.message : fallback;
}

function formatAuditTime(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Oslo',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

export function StaffWorkspace() {
  const [tab, setTab] = useState<StaffTab>('rooms');
  const [rooms, setRooms] = useState<Room[]>([]);
  const [closures, setClosures] = useState<RoomClosure[]>([]);
  const [bookings, setBookings] = useState<StaffBooking[]>([]);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);

  const [newRoom, setNewRoom] = useState({ name: '', capacity: '4', location: '' });
  const [roomBusy, setRoomBusy] = useState(false);
  const [editRoomId, setEditRoomId] = useState<string | null>(null);
  const [editRoom, setEditRoom] = useState({ name: '', capacity: '', location: '' });
  const [offlineConfirmId, setOfflineConfirmId] = useState<string | null>(null);

  const [closureRoomId, setClosureRoomId] = useState('');
  const [closureDate, setClosureDate] = useState(defaultBookingDate);
  const [closureStart, setClosureStart] = useState('10:00');
  const [closureEnd, setClosureEnd] = useState('11:00');
  const [closureReason, setClosureReason] = useState('');
  const [closureBusy, setClosureBusy] = useState(false);
  const [revokeConfirmId, setRevokeConfirmId] = useState<string | null>(null);

  const [bookingFilter, setBookingFilter] = useState<BookingFilter>('all');
  const [cancelBookingId, setCancelBookingId] = useState<string | null>(null);
  const [staffReason, setStaffReason] = useState('');
  const [bookingBusy, setBookingBusy] = useState(false);

  const [auditFilter, setAuditFilter] = useState<AuditFilter>('all');

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const [roomResult, closureResult, bookingResult, auditResult] = await Promise.all([
        api<{ rooms: Room[] }>('/api/staff/rooms'),
        api<{ closures: RoomClosure[] }>('/api/staff/closures'),
        api<{ bookings: StaffBooking[] }>('/api/staff/bookings'),
        api<{ events: AuditEvent[] }>('/api/staff/audit'),
      ]);
      setRooms(roomResult.rooms);
      setClosures(closureResult.closures);
      setBookings(bookingResult.bookings);
      setEvents(auditResult.events);
      if (!quiet) setLoadError('');
    } catch (caught) {
      const message = errorMessage(caught, 'Could not load the staff workspace.');
      if (quiet) setNotice({ kind: 'error', message });
      else setLoadError(message);
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setClosureRoomId((current) => {
      if (rooms.some((room) => room.id === current && room.isActive)) return current;
      return rooms.find((room) => room.isActive)?.id ?? '';
    });
  }, [rooms]);

  async function createRoom(event: FormEvent) {
    event.preventDefault();
    if (roomBusy) return;
    setRoomBusy(true);
    setNotice(null);
    try {
      const result = await api<{ room: Room }>('/api/staff/rooms', {
        method: 'POST',
        body: JSON.stringify({ ...newRoom, capacity: Number(newRoom.capacity) }),
      });
      setNewRoom({ name: '', capacity: '4', location: '' });
      setNotice({ kind: 'success', message: `${result.room.name} is now listed for booking.` });
      await load(true);
    } catch (caught) {
      setNotice({ kind: 'error', message: errorMessage(caught, 'Could not create the room.') });
    } finally {
      setRoomBusy(false);
    }
  }

  function beginEdit(room: Room) {
    setEditRoomId(room.id);
    setEditRoom({ name: room.name, capacity: String(room.capacity), location: room.location });
    setOfflineConfirmId(null);
  }

  async function saveRoom(event: FormEvent, id: string) {
    event.preventDefault();
    if (roomBusy) return;
    setRoomBusy(true);
    setNotice(null);
    try {
      const result = await api<{ room: Room }>(`/api/staff/rooms/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...editRoom, capacity: Number(editRoom.capacity) }),
      });
      setEditRoomId(null);
      setNotice({ kind: 'success', message: `${result.room.name} details saved.` });
      await load(true);
    } catch (caught) {
      setNotice({ kind: 'error', message: errorMessage(caught, 'Could not update the room.') });
    } finally {
      setRoomBusy(false);
    }
  }

  async function changeRoomAvailability(room: Room, isActive: boolean) {
    if (roomBusy) return;
    setRoomBusy(true);
    setNotice(null);
    try {
      const result = await api<{ room: Room; cancelledBookings: number }>(`/api/staff/rooms/${room.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify(isActive ? { isActive: true } : { isActive: false }),
      });
      setOfflineConfirmId(null);
      if (isActive) {
        setNotice({ kind: 'success', message: `${result.room.name} is back in the student catalogue.` });
      } else {
        const suffix =
          result.cancelledBookings > 0
            ? ` ${result.cancelledBookings} upcoming reservation${result.cancelledBookings === 1 ? ' was' : 's were'} cancelled and the reason was added to student history.`
            : ' It is hidden from students and no longer accepts bookings.';
        setNotice({ kind: 'success', message: `${result.room.name} taken offline.${suffix}` });
      }
      await load(true);
    } catch (caught) {
      setNotice({ kind: 'error', message: errorMessage(caught, 'Could not change room availability.') });
    } finally {
      setRoomBusy(false);
    }
  }

  async function scheduleClosure(event: FormEvent) {
    event.preventDefault();
    if (closureBusy) return;
    const start = resolveOsloDateTime(closureDate, closureStart);
    const end = resolveOsloDateTime(closureDate, closureEnd);
    if (!start.ok || !end.ok) {
      setNotice({
        kind: 'error',
        message: 'That wall time does not exist in Europe/Oslo. Choose a time outside the daylight-saving gap.',
      });
      return;
    }
    if (Date.parse(end.iso) <= Date.parse(start.iso)) {
      setNotice({ kind: 'error', message: 'The maintenance end must be later than its start.' });
      return;
    }
    setClosureBusy(true);
    setNotice(null);
    try {
      const result = await api<{ closure: RoomClosure; cancelledBookings: number }>('/api/staff/closures', {
        method: 'POST',
        body: JSON.stringify({
          roomId: closureRoomId,
          startsAt: start.iso,
          endsAt: end.iso,
          reason: closureReason,
        }),
      });
      setClosureReason('');
      const affected =
        result.cancelledBookings > 0
          ? `${result.cancelledBookings} overlapping reservation${result.cancelledBookings === 1 ? ' was' : 's were'} cancelled automatically.`
          : 'No existing reservations overlapped.';
      setNotice({ kind: 'success', message: `Maintenance scheduled for ${result.closure.roomName}. ${affected}` });
      await load(true);
    } catch (caught) {
      setNotice({ kind: 'error', message: errorMessage(caught, 'Could not schedule maintenance.') });
    } finally {
      setClosureBusy(false);
    }
  }

  async function revokeClosure(closure: RoomClosure) {
    if (closureBusy) return;
    setClosureBusy(true);
    setNotice(null);
    try {
      await api<{ closure: RoomClosure }>(`/api/staff/closures/${closure.id}/revoke`, { method: 'PATCH' });
      setRevokeConfirmId(null);
      setNotice({
        kind: 'success',
        message: `Maintenance window for ${closure.roomName} removed. Its time is bookable again; reservations already cancelled stay in history.`,
      });
      await load(true);
    } catch (caught) {
      setNotice({ kind: 'error', message: errorMessage(caught, 'Could not remove the maintenance window.') });
    } finally {
      setClosureBusy(false);
    }
  }

  async function cancelOnBehalf(booking: StaffBooking) {
    if (bookingBusy) return;
    const reason = staffReason.trim();
    if (reason.length < 2) {
      setNotice({ kind: 'error', message: 'Give the student a reason of at least two characters.' });
      return;
    }
    setBookingBusy(true);
    setNotice(null);
    try {
      await api<{ booking: StaffBooking }>(`/api/staff/bookings/${booking.id}/cancel`, {
        method: 'PATCH',
        body: JSON.stringify({ reason }),
      });
      setCancelBookingId(null);
      setStaffReason('');
      setNotice({
        kind: 'success',
        message: `Booking for ${booking.studentName} cancelled. The reason will appear in their reservation history.`,
      });
      await load(true);
    } catch (caught) {
      setNotice({ kind: 'error', message: errorMessage(caught, 'Could not cancel the booking.') });
    } finally {
      setBookingBusy(false);
    }
  }

  const activeRooms = rooms.filter((room) => room.isActive);
  const visibleBookings = bookings.filter((booking) => bookingFilter === 'all' || booking.status === bookingFilter);
  const visibleEvents = events.filter((event) => auditFilter === 'all' || event.entityType === auditFilter);
  const counts: Record<StaffTab, number> = {
    rooms: rooms.length,
    maintenance: closures.length,
    bookings: bookings.filter((booking) => booking.status === 'active').length,
    audit: events.length,
  };

  return (
    <section className="staff-workspace" aria-labelledby="staff-workspace-title">
      <div className="section-heading-row">
        <div>
          <h2 id="staff-workspace-title">Staff workspace</h2>
          <p className="section-lead">Maintain rooms and closures, review reservations, and trace every change in the audit log.</p>
        </div>
        <button className="button button-secondary" type="button" onClick={() => void load()} disabled={loading || roomBusy || closureBusy || bookingBusy}>
          Refresh workspace
        </button>
      </div>

      <div className="staff-tabs" role="tablist" aria-label="Staff tools">
        {TABS.map((item) => (
          <button
            key={item.id}
            id={`staff-tab-${item.id}`}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            aria-controls={`staff-panel-${item.id}`}
            className={'staff-tab' + (tab === item.id ? ' staff-tab-active' : '')}
            onClick={() => { setTab(item.id); setNotice(null); }}
          >
            {item.label} <span className="staff-tab-count">{counts[item.id]}</span>
          </button>
        ))}
      </div>

      {notice && <p className={'form-' + notice.kind + ' staff-notice'} role={notice.kind === 'error' ? 'alert' : 'status'}>{notice.message}</p>}

      {loading && (
        <div className="state-panel" role="status">
          <span className="spinner" aria-hidden="true" />
          <p>Loading staff tools…</p>
        </div>
      )}

      {!loading && loadError && (
        <div className="state-panel state-error" role="alert">
          <h3>Staff tools could not be loaded</h3>
          <p>{loadError}</p>
          <button className="button button-secondary" type="button" onClick={() => void load()}>Try again</button>
        </div>
      )}

      {!loading && !loadError && (
        <div id={`staff-panel-${tab}`} role="tabpanel" aria-labelledby={`staff-tab-${tab}`} className="staff-panel">
          {tab === 'rooms' && (
            <>
              <form className="staff-form" onSubmit={(event) => void createRoom(event)} aria-labelledby="add-room-title">
                <h3 id="add-room-title">Add a room</h3>
                <div className="staff-form-grid">
                  <label className="field">
                    <span>Room name</span>
                    <input value={newRoom.name} onChange={(event) => setNewRoom({ ...newRoom, name: event.target.value })} required minLength={2} maxLength={80} placeholder="e.g. Cedar Seminar Room" />
                  </label>
                  <label className="field">
                    <span>Capacity</span>
                    <input type="number" min={1} max={100} step={1} value={newRoom.capacity} onChange={(event) => setNewRoom({ ...newRoom, capacity: event.target.value })} required />
                  </label>
                  <label className="field staff-field-wide">
                    <span>Location</span>
                    <input value={newRoom.location} onChange={(event) => setNewRoom({ ...newRoom, location: event.target.value })} required minLength={2} maxLength={120} placeholder="Building, floor and room number" />
                  </label>
                </div>
                <button className="button button-primary" type="submit" disabled={roomBusy}>{roomBusy ? 'Adding room…' : 'Add room'}</button>
              </form>

              <ul className="staff-list" aria-label="All rooms">
                {rooms.map((room) => (
                  <li className="staff-row" key={room.id}>
                    {editRoomId === room.id ? (
                      <form className="staff-inline-form" onSubmit={(event) => void saveRoom(event, room.id)} aria-label={`Edit ${room.name}`}>
                        <div className="staff-form-grid">
                          <label className="field">
                            <span>Edit room name</span>
                            <input value={editRoom.name} onChange={(event) => setEditRoom({ ...editRoom, name: event.target.value })} required minLength={2} maxLength={80} />
                          </label>
                          <label className="field">
                            <span>Edit capacity</span>
                            <input type="number" min={1} max={100} step={1} value={editRoom.capacity} onChange={(event) => setEditRoom({ ...editRoom, capacity: event.target.value })} required />
                          </label>
                          <label className="field staff-field-wide">
                            <span>Edit location</span>
                            <input value={editRoom.location} onChange={(event) => setEditRoom({ ...editRoom, location: event.target.value })} required minLength={2} maxLength={120} />
                          </label>
                        </div>
                        <div className="staff-row-actions">
                          <button className="button button-primary" type="submit" disabled={roomBusy}>{roomBusy ? 'Saving…' : 'Save room details'}</button>
                          <button className="button button-ghost" type="button" onClick={() => setEditRoomId(null)} disabled={roomBusy}>Cancel edit</button>
                        </div>
                      </form>
                    ) : (
                      <div className="staff-row-head">
                        <div className="staff-row-main">
                          <h3>{room.name}</h3>
                          <p>Capacity: {room.capacity}</p>
                          <p>{room.location}</p>
                        </div>
                        <div className="staff-row-actions">
                          <span className={'status-badge ' + (room.isActive ? 'status-active' : 'status-cancelled')}>{room.isActive ? 'Active' : 'Hidden'}</span>
                          <button className="button button-ghost" type="button" onClick={() => beginEdit(room)}>Edit {room.name}</button>
                          {room.isActive ? (
                            <button className="button button-ghost-danger" type="button" onClick={() => setOfflineConfirmId(room.id)}>Take offline</button>
                          ) : (
                            <button className="button button-secondary" type="button" disabled={roomBusy} onClick={() => void changeRoomAvailability(room, true)}>Restore to catalogue</button>
                          )}
                        </div>
                      </div>
                    )}
                    {offlineConfirmId === room.id && (
                      <div className="confirm-box staff-confirm" role="group" aria-label={`Confirm taking ${room.name} offline`}>
                        <p>Take {room.name} offline? It disappears from the student catalogue, new bookings are refused, and upcoming active reservations are cancelled with a visible staff reason. Previously cancelled history is not restored later.</p>
                        <div className="confirm-actions">
                          <button className="button button-danger" type="button" disabled={roomBusy} onClick={() => void changeRoomAvailability(room, false)}>Confirm take offline</button>
                          <button className="button button-ghost" type="button" disabled={roomBusy} onClick={() => setOfflineConfirmId(null)}>Keep room online</button>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}

          {tab === 'maintenance' && (
            <>
              <form className="staff-form" onSubmit={(event) => void scheduleClosure(event)} aria-labelledby="schedule-maintenance-title">
                <h3 id="schedule-maintenance-title">Schedule a maintenance closure</h3>
                <p className="staff-help">Students cannot book a room inside an active closure. Overlapping active reservations are cancelled in the same transaction and keep the reason you enter here.</p>
                <div className="staff-form-grid">
                  <label className="field staff-field-wide">
                    <span>Maintenance room</span>
                    <select value={closureRoomId} onChange={(event) => setClosureRoomId(event.target.value)} required disabled={activeRooms.length === 0}>
                      {activeRooms.length === 0 && <option value="">No active rooms</option>}
                      {activeRooms.map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
                    </select>
                  </label>
                  <label className="field">
                    <span>Maintenance date</span>
                    <input type="date" value={closureDate} onChange={(event) => setClosureDate(event.target.value)} required />
                  </label>
                  <label className="field">
                    <span>Maintenance start</span>
                    <input type="time" value={closureStart} onChange={(event) => setClosureStart(event.target.value)} required />
                  </label>
                  <label className="field">
                    <span>Maintenance end</span>
                    <input type="time" value={closureEnd} onChange={(event) => setClosureEnd(event.target.value)} required />
                  </label>
                  <label className="field staff-field-wide">
                    <span>Maintenance reason</span>
                    <input value={closureReason} onChange={(event) => setClosureReason(event.target.value)} required minLength={2} maxLength={200} placeholder="e.g. Projector replacement" />
                  </label>
                </div>
                <p className="staff-help">Times are Europe/Oslo. A spring daylight-saving gap is rejected; a repeated autumn time uses the earlier occurrence.</p>
                <button className="button button-primary" type="submit" disabled={closureBusy || activeRooms.length === 0}>{closureBusy ? 'Scheduling…' : 'Schedule maintenance'}</button>
              </form>

              <h3>Active maintenance windows</h3>
              {closures.length === 0 ? (
                <p className="state-panel">No maintenance windows are scheduled.</p>
              ) : (
                <ul className="staff-list" aria-label="Maintenance windows">
                  {closures.map((closure) => {
                    const nowMs = Date.now();
                    const starts = Date.parse(closure.startsAt);
                    const ends = Date.parse(closure.endsAt);
                    const status = starts > nowMs ? 'Upcoming' : ends > nowMs ? 'In progress' : 'Ended';
                    return (
                      <li className="staff-row" key={closure.id}>
                        <div className="staff-row-head">
                          <div className="staff-row-main">
                            <h3>{closure.roomName}</h3>
                            <p>{formatOsloRange(closure.startsAt, closure.endsAt)}</p>
                            <p>Reason: {closure.reason}</p>
                            <p>Recorded by {closure.createdByName}</p>
                          </div>
                          <div className="staff-row-actions">
                            <span className={'status-badge ' + (status === 'Upcoming' ? 'status-upcoming' : status === 'In progress' ? 'status-active' : 'status-cancelled')}>{status}</span>
                            {ends > nowMs && <button className="button button-ghost-danger" type="button" onClick={() => setRevokeConfirmId(closure.id)}>Remove window</button>}
                          </div>
                        </div>
                        {revokeConfirmId === closure.id && (
                          <div className="confirm-box staff-confirm" role="group" aria-label={`Confirm removing maintenance for ${closure.roomName}`}>
                            <p>Remove this maintenance window? Its time can be booked again. Students whose reservations were already cancelled stay cancelled and keep the reason in their history.</p>
                            <div className="confirm-actions">
                              <button className="button button-danger" type="button" disabled={closureBusy} onClick={() => void revokeClosure(closure)}>Confirm remove window</button>
                              <button className="button button-ghost" type="button" disabled={closureBusy} onClick={() => setRevokeConfirmId(null)}>Keep window</button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}

          {tab === 'bookings' && (
            <>
              <div className="staff-toolbar">
                <label className="field staff-filter">
                  <span>Filter reservations</span>
                  <select value={bookingFilter} onChange={(event) => setBookingFilter(event.target.value as BookingFilter)}>
                    <option value="all">All reservations</option>
                    <option value="active">Active only</option>
                    <option value="cancelled">Cancelled history</option>
                  </select>
                </label>
                <p>Showing {visibleBookings.length} of {bookings.length}. Cancelling here is recorded under your staff account and the reason is shown to the student.</p>
              </div>
              {visibleBookings.length === 0 ? (
                <p className="state-panel">No reservations match this filter.</p>
              ) : (
                <ul className="staff-list" aria-label="All reservations">
                  {visibleBookings.map((booking) => (
                    <li className="staff-row" key={booking.id}>
                      <div className="staff-row-head">
                        <div className="staff-row-main">
                          <div className="booking-title-row">
                            <h3>{booking.roomName}</h3>
                            <span className={'status-badge status-' + booking.status}>{booking.status === 'active' ? 'Active' : 'Cancelled'}</span>
                          </div>
                          <p>{booking.studentName} ({booking.studentEmail})</p>
                          <p>{formatOsloRange(booking.startsAt, booking.endsAt)}</p>
                          <p>{booking.roomLocation}</p>
                          {booking.status === 'cancelled' && booking.cancellationReason && <p>Staff reason: {booking.cancellationReason}</p>}
                        </div>
                        {booking.status === 'active' && (
                          <div className="staff-row-actions">
                            <button className="button button-ghost-danger" type="button" onClick={() => { setCancelBookingId(booking.id); setStaffReason(''); setNotice(null); }}>Cancel reservation</button>
                          </div>
                        )}
                      </div>
                      {cancelBookingId === booking.id && (
                        <form className="staff-inline-form" onSubmit={(event) => { event.preventDefault(); void cancelOnBehalf(booking); }} aria-label={`Cancel reservation for ${booking.studentName}`}>
                          <label className="field">
                            <span>Reason for {booking.studentName}</span>
                            <input value={staffReason} onChange={(event) => setStaffReason(event.target.value)} required minLength={2} maxLength={200} placeholder="e.g. Room needed for an urgent repair" />
                          </label>
                          <div className="staff-row-actions">
                            <button className="button button-danger" type="submit" disabled={bookingBusy}>{bookingBusy ? 'Cancelling…' : 'Confirm staff cancellation'}</button>
                            <button className="button button-ghost" type="button" disabled={bookingBusy} onClick={() => { setCancelBookingId(null); setStaffReason(''); }}>Keep reservation</button>
                          </div>
                        </form>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}

          {tab === 'audit' && (
            <>
              <div className="staff-toolbar">
                <label className="field staff-filter">
                  <span>Filter audit events</span>
                  <select value={auditFilter} onChange={(event) => setAuditFilter(event.target.value as AuditFilter)}>
                    <option value="all">All events</option>
                    <option value="room">Room changes</option>
                    <option value="maintenance">Maintenance</option>
                    <option value="booking">Reservation cancellations</option>
                  </select>
                </label>
                <p>Newest first. Every staff write is appended in the same transaction as the change; the database blocks editing or deleting these entries.</p>
              </div>
              {visibleEvents.length === 0 ? (
                <p className="state-panel">{events.length === 0 ? 'No staff actions recorded yet.' : 'No events match this filter.'}</p>
              ) : (
                <ol className="audit-list" aria-label="Audit log entries">
                  {visibleEvents.map((event) => (
                    <li className="audit-entry" key={event.id}>
                      <div className="audit-heading">
                        <strong>{ACTION_LABELS[event.action] ?? event.action}</strong>
                        <time dateTime={event.occurredAt}>{formatAuditTime(event.occurredAt)}</time>
                      </div>
                      <p>{event.summary}</p>
                      <p className="audit-meta">{event.actor.fullName} ({event.actor.email}) · <code>{event.action}</code></p>
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
