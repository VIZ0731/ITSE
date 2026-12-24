import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type Room, type Student, type View } from './api';
import { BookingForm } from './components/BookingForm';
import { HelpPanel } from './components/HelpPanel';
import { LoginScreen } from './components/LoginScreen';
import { MyBookings } from './components/MyBookings';
import { RoomCatalogue } from './components/RoomCatalogue';

type AuthState = { status: 'loading' } | { status: 'anonymous' } | { status: 'error'; message: string } | { status: 'authenticated'; student: Student };

const NAV_ITEMS: Array<{ view: View; label: string; glyph: string }> = [
  { view: 'rooms', label: 'Rooms', glyph: '⌂' },
  { view: 'bookings', label: 'My bookings', glyph: '◷' },
  { view: 'help', label: 'Help', glyph: '?' },
];

export default function App() {
  const [auth, setAuth] = useState<AuthState>({ status: 'loading' });
  const restoreSession = useCallback(async () => {
    setAuth({ status: 'loading' });
    try {
      const result = await api<{ student: Student }>('/api/auth/me');
      setAuth({ status: 'authenticated', student: result.student });
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) setAuth({ status: 'anonymous' });
      else setAuth({ status: 'error', message: caught instanceof ApiError ? caught.message : 'Could not reach the server.' });
    }
  }, []);

  useEffect(() => {
    void restoreSession();
  }, [restoreSession]);

  if (auth.status === 'loading') {
    return <main className="boot-screen"><span className="spinner" aria-hidden="true" /><p role="status">Opening Campus Rooms…</p></main>;
  }
  if (auth.status === 'error') {
    return <main className="boot-screen"><h1>We could not open Campus Rooms</h1><p role="alert">{auth.message}</p><button className="button button-primary" type="button" onClick={() => void restoreSession()}>Try again</button></main>;
  }
  if (auth.status === 'anonymous') return <LoginScreen onLogin={(student) => setAuth({ status: 'authenticated', student })} />;
  return <Workspace student={auth.student} onSignedOut={() => setAuth({ status: 'anonymous' })} />;
}

function Workspace({ student, onSignedOut }: { student: Student; onSignedOut: () => void }) {
  const [view, setView] = useState<View>('rooms');
  const [menuOpen, setMenuOpen] = useState(false);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [roomsError, setRoomsError] = useState('');
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [bookingRefreshKey, setBookingRefreshKey] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');

  const loadRooms = useCallback(async () => {
    setRoomsLoading(true);
    setRoomsError('');
    try {
      const result = await api<{ rooms: Room[] }>('/api/rooms');
      setRooms(result.rooms);
    } catch (caught) {
      setRoomsError(caught instanceof ApiError ? caught.message : 'Could not load rooms.');
    } finally {
      setRoomsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRooms();
  }, [loadRooms]);

  useEffect(() => {
    if (!menuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [menuOpen]);

  function navigate(next: View) {
    setView(next);
    setMenuOpen(false);
  }

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutError('');
    try {
      await api<void>('/api/auth/logout', { method: 'POST' });
      onSignedOut();
    } catch {
      setSignOutError('Could not sign out. Please try again.');
      setSigningOut(false);
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-head">
          <a className="brand-mark brand-sidebar" href="#main-content" onClick={(event) => { event.preventDefault(); navigate('rooms'); }}>
            <span aria-hidden="true">◒</span> Campus Rooms
          </a>
          <button className="menu-toggle" type="button" aria-label={menuOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={menuOpen} aria-controls="primary-navigation" onClick={() => setMenuOpen((open) => !open)}>
            <span aria-hidden="true">☰</span> Menu
          </button>
        </div>
        <nav id="primary-navigation" className={'primary-nav' + (menuOpen ? ' nav-open' : '')} aria-label="Primary navigation">
          <p className="nav-label">Workspace</p>
          {NAV_ITEMS.map((item) => (
            <button key={item.view} type="button" className={'nav-item' + (view === item.view ? ' nav-item-active' : '')} aria-current={view === item.view ? 'page' : undefined} onClick={() => navigate(item.view)}>
              <span className="nav-glyph" aria-hidden="true">{item.glyph}</span>{item.label}
              {item.view === 'bookings' && bookingRefreshKey > 0 && <span className="nav-dot" aria-hidden="true" />}
            </button>
          ))}
          <div className="sidebar-account">
            <span className="avatar" aria-hidden="true">{student.fullName.slice(0, 1)}</span>
            <div>
              <p className="account-name">{student.fullName}</p>
              <p className="account-role">Student · demo account</p>
            </div>
          </div>
          {signOutError && <p className="signout-error" role="alert">{signOutError}</p>}
          <button className="signout-button" type="button" onClick={() => void handleSignOut()} disabled={signingOut}>{signingOut ? 'Signing out…' : 'Sign out'}</button>
        </nav>
      </aside>

      <div className="content-column">
        <header className="topbar">
          <span className="demo-badge">Course demo</span>
          <span className="topbar-note">Sample rooms and local student accounts</span>
        </header>
        <main id="main-content" className="main-content" tabIndex={-1}>
          {view === 'rooms' && (
            <>
              <RoomCatalogue rooms={rooms} loading={roomsLoading} error={roomsError} selectedRoomId={selectedRoomId} onRetry={() => void loadRooms()} onSelect={setSelectedRoomId} />
              {selectedRoomId && rooms.some((room) => room.id === selectedRoomId) && (
                <BookingForm key={selectedRoomId} rooms={rooms} initialRoomId={selectedRoomId} onBooked={() => setBookingRefreshKey((key) => key + 1)} />
              )}
            </>
          )}
          {view === 'bookings' && <MyBookings refreshKey={bookingRefreshKey} />}
          {view === 'help' && <HelpPanel />}
        </main>
        <footer className="site-footer"><p>Campus Rooms · Introduction to Software Engineering course project</p><p>{student.email}</p></footer>
      </div>
    </div>
  );
}
