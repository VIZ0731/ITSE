import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type Room, type Student, type View } from './api';
import { BookingForm } from './components/BookingForm';
import { HelpPanel } from './components/HelpPanel';
import { LoginScreen } from './components/LoginScreen';
import { MyBookings } from './components/MyBookings';
import { RoomCatalogue } from './components/RoomCatalogue';
import { StaffWorkspace } from './components/StaffWorkspace';

type AuthState = { status: 'loading' } | { status: 'anonymous' } | { status: 'error'; message: string } | { status: 'authenticated'; student: Student };

const NAV_ITEMS: Array<{ view: View; label: string }> = [
  { view: 'rooms', label: 'Rooms' },
  { view: 'bookings', label: 'My bookings' },
  { view: 'help', label: 'Help' },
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
    return <main className="boot-screen"><span className="spinner" aria-hidden="true" /><p role="status">Loading…</p></main>;
  }
  if (auth.status === 'error') {
    return <main className="boot-screen"><h1>Campus Rooms could not be opened</h1><p role="alert">{auth.message}</p><button className="button button-primary" type="button" onClick={() => void restoreSession()}>Try again</button></main>;
  }
  if (auth.status === 'anonymous') return <LoginScreen onLogin={(student) => setAuth({ status: 'authenticated', student })} />;
  return <Workspace student={auth.student} onSignedOut={() => setAuth({ status: 'anonymous' })} />;
}

function Workspace({ student, onSignedOut }: { student: Student; onSignedOut: () => void }) {
  const isStaff = student.role === 'staff';
  const navItems = isStaff ? [{ view: 'staff' as const, label: 'Staff workspace' }] : NAV_ITEMS;
  const homeView: View = isStaff ? 'staff' : 'rooms';
  const [view, setView] = useState<View>(homeView);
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
    if (!isStaff) void loadRooms();
  }, [isStaff, loadRooms]);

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
          <a className="brand-mark brand-sidebar" href="#main-content" onClick={(event) => { event.preventDefault(); navigate(homeView); }}>
            Campus Rooms
          </a>
          <button className="menu-toggle" type="button" aria-label={menuOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={menuOpen} aria-controls="primary-navigation" onClick={() => setMenuOpen((open) => !open)}>
            Menu
          </button>
        </div>
        <nav id="primary-navigation" className={'primary-nav' + (menuOpen ? ' nav-open' : '')} aria-label="Primary navigation">
          {navItems.map((item) => (
            <button key={item.view} type="button" className={'nav-item' + (view === item.view ? ' nav-item-active' : '')} aria-current={view === item.view ? 'page' : undefined} onClick={() => navigate(item.view)}>
              {item.label}
            </button>
          ))}
          <div className="sidebar-account">
            <div>
              <p className="account-name">{student.fullName}</p>
              <p className="account-email">{student.email}</p>
            </div>
          </div>
          {signOutError && <p className="signout-error" role="alert">{signOutError}</p>}
          <button className="signout-button" type="button" onClick={() => void handleSignOut()} disabled={signingOut}>{signingOut ? 'Signing out…' : 'Sign out'}</button>
        </nav>
      </aside>

      <div className="content-column">
        <header className="topbar">
          <p>{isStaff ? 'Staff tools: rooms, maintenance windows, reservations and audit log.' : 'Demo data: sample rooms and local student accounts.'}</p>
        </header>
        <main id="main-content" className="main-content" tabIndex={-1}>
          {!isStaff && view === 'rooms' && (
            <>
              <RoomCatalogue rooms={rooms} loading={roomsLoading} error={roomsError} selectedRoomId={selectedRoomId} onRetry={() => void loadRooms()} onSelect={setSelectedRoomId} />
              {selectedRoomId && rooms.some((room) => room.id === selectedRoomId) && (
                <BookingForm key={selectedRoomId} rooms={rooms} initialRoomId={selectedRoomId} onBooked={() => setBookingRefreshKey((key) => key + 1)} />
              )}
            </>
          )}
          {!isStaff && view === 'bookings' && <MyBookings refreshKey={bookingRefreshKey} />}
          {!isStaff && view === 'help' && <HelpPanel />}
          {isStaff && <StaffWorkspace />}
        </main>
        <footer className="site-footer"><p>Campus Rooms - Introduction to Software Engineering course project</p><p>{student.email}</p></footer>
      </div>
    </div>
  );
}
