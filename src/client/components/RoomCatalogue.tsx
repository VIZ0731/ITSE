import type { Room } from '../api';

interface Props {
  rooms: Room[];
  loading: boolean;
  error: string;
  selectedRoomId: string | null;
  onRetry: () => void;
  onSelect: (roomId: string) => void;
}

const ROOM_GLYPHS = ['01', '02', '03', '04', '05', '06'];

export function RoomCatalogue({ rooms, loading, error, selectedRoomId, onRetry, onSelect }: Props) {
  return (
    <section aria-labelledby="rooms-title">
      <p className="eyebrow">Find your space</p>
      <h2 id="rooms-title">Available study rooms</h2>
      <p className="section-lead">Choose a room, then pick a date and time that works for you.</p>
      {loading && (
        <div className="state-panel" role="status">
          <span className="spinner" aria-hidden="true" />
          <p>Loading rooms…</p>
        </div>
      )}
      {!loading && error && (
        <div className="state-panel state-error" role="alert">
          <h3>Rooms are unavailable</h3>
          <p>{error}</p>
          <button className="button button-secondary" type="button" onClick={onRetry}>Try again</button>
        </div>
      )}
      {!loading && !error && rooms.length === 0 && (
        <div className="state-panel">
          <h3>No rooms are open right now</h3>
          <p>There are no active rooms to show. Please check back later.</p>
        </div>
      )}
      {!loading && !error && rooms.length > 0 && (
        <div className="room-grid">
          {rooms.map((room, index) => (
            <article className={'room-card' + (selectedRoomId === room.id ? ' room-card-selected' : '')} key={room.id}>
              <div className="room-card-top">
                <span className="room-index" aria-hidden="true">{ROOM_GLYPHS[index % ROOM_GLYPHS.length]}</span>
                <span className="capacity-pill">{room.capacity} seats</span>
              </div>
              <h3>{room.name}</h3>
              <p className="room-location">{room.location}</p>
              <p className="room-capacity">Up to {room.capacity} people · Study space</p>
              <button
                className="button button-card"
                type="button"
                aria-label={`Reserve ${room.name}`}
                onClick={() => onSelect(room.id)}
              >
                {selectedRoomId === room.id ? 'Selected for booking' : 'Reserve this room'} <span aria-hidden="true">→</span>
              </button>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
