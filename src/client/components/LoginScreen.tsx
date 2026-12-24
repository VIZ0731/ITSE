import { useState, type FormEvent } from 'react';
import { api, ApiError, type Student } from '../api';

interface Props {
  onLogin: (student: Student) => void;
}

export function LoginScreen({ onLogin }: Props) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const result = await api<{ student: Student }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      onLogin(result.student);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not sign in.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="login-layout">
      <section className="login-intro" aria-labelledby="welcome-title">
        <p className="eyebrow">Introduction to Software Engineering • Course demo</p>
        <h1 id="welcome-title">A quieter place to study.</h1>
        <p className="lede">
          Find a room on campus, reserve the hours you need, and manage your own bookings in one place.
        </p>
        <div className="login-art" aria-hidden="true">
          <span className="art-orbit orbit-one" />
          <span className="art-orbit orbit-two" />
          <span className="art-dot dot-one" />
          <span className="art-dot dot-two" />
          <span className="art-door" />
        </div>
        <p className="fine-print">Local course demo. Not connected to a university identity provider.</p>
      </section>

      <section className="login-panel" aria-labelledby="signin-title">
        <p className="brand-mark"><span aria-hidden="true">◒</span> Campus Rooms</p>
        <h2 id="signin-title">Welcome back</h2>
        <p className="muted">Sign in with a demo student account to book a room.</p>
        <form onSubmit={handleSubmit} noValidate>
          <label htmlFor="login-email">Email</label>
          <input
            id="login-email"
            name="email"
            type="email"
            autoComplete="username"
            placeholder="you@example.test"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
          <label htmlFor="login-password">Password</label>
          <input
            id="login-password"
            name="password"
            type="password"
            autoComplete="current-password"
            placeholder="Enter your password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button button-primary button-wide" type="submit" disabled={submitting}>
            {submitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <aside className="demo-note" aria-label="Demo accounts">
          <strong>Course demo accounts</strong>
          <p>Use either student below. Both share the sample password.</p>
          <code>alice@demo.itse.test</code>
          <code>bob@demo.itse.test</code>
          <p>Password: <code>DemoPass123!</code></p>
        </aside>
      </section>
    </main>
  );
}
