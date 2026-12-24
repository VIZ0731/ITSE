import type { Room } from '../api';

interface Props {
  rooms: Room[];
  loading: boolean;
  error: string;
  selectedRoomId: string | null;
  onRetry: () => void;
  onSelect: (roomId: string) => void;
}

export function RoomCatalogue({ rooms, loading, error, selectedRoomId, onRetry, onSelect }: Props) {
  return (
    <section aria-labelledby="rooms-title">
      <h2 id="rooms-title">Available study rooms</h2>
      <p className="section-lead">Select a room to start a booking.</p>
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
          {rooms.map((room) => (
            <article className={'room-card' + (selectedRoomId === room.id ? ' room-card-selected' : '')} key={room.id}>
              <h3>{room.name}</h3>
              <p className="room-location">{room.location}</p>
              <p className="room-capacity">Capacity: {room.capacity}</p>
              <button
                className="button button-card"
                type="button"
                aria-label={`Reserve ${room.name}`}
                onClick={() => onSelect(room.id)}
              >
                {selectedRoomId === room.id ? 'Selected for booking' : 'Reserve room'}
              </button>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
