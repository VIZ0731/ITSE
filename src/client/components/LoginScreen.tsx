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
    <main className="login-page">
      <section className="login-card" aria-labelledby="signin-title">
        <p className="brand">Campus Rooms</p>
        <h1 id="signin-title">Welcome back</h1>
        <p className="muted">Sign in to book a study room or manage the campus workspace.</p>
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
          <p><strong>Demo accounts</strong></p>
          <p>Alice: <code>alice@demo.itse.test</code></p>
          <p>Bob: <code>bob@demo.itse.test</code></p>
          <p>Staff: <code>staff@demo.itse.test</code></p>
          <p>Password for all demo accounts: <code>DemoPass123!</code></p>
          <p>This is a local course demo, not a university identity provider.</p>
        </aside>
      </section>
    </main>
  );
}
