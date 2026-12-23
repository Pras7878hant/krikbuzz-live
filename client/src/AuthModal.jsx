import { useEffect, useState } from 'react';
import { postJson } from './api.js';

export default function AuthModal({ onClose, onAuthenticated }) {
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [demoSubmitting, setDemoSubmitting] = useState(false);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  async function submit(event) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const path = mode === 'login' ? '/api/auth/login' : '/api/auth/signup';
      const credentials = mode === 'login'
        ? { email, password }
        : { name, email, password };
      const result = await postJson(path, credentials);
      onAuthenticated(result);
      onClose();
    } catch (requestError) {
      setError(requestError.message || 'Unable to authenticate right now.');
    } finally {
      setSubmitting(false);
    }
  }

  async function continueAsDemo() {
    setError('');
    setDemoSubmitting(true);
    try {
      const result = await postJson('/api/auth/demo', {});
      onAuthenticated(result);
      onClose();
    } catch (requestError) {
      setError(requestError.message || 'Unable to sign in as a demo fan.');
    } finally {
      setDemoSubmitting(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="auth-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-title"
        aria-describedby="auth-description"
      >
        <div className="modal-heading">
          <div>
            <p className="eyebrow">YOUR MATCHDAY PROFILE</p>
            <h2 id="auth-title">{mode === 'login' ? 'Welcome back' : 'Join the crowd'}</h2>
          </div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Close sign in">
            <IconClose />
          </button>
        </div>
        <p id="auth-description" className="muted-copy">
          Sign in to predict overs, chat with fans and receive wicket alerts.
        </p>
        <button
          className="demo-signin-button"
          type="button"
          onClick={() => void continueAsDemo()}
          disabled={submitting || demoSubmitting}
        >
          {demoSubmitting ? 'Joining the crowd…' : 'Continue as Demo Fan'}
        </button>
        <div className="auth-tabs" role="tablist" aria-label="Authentication">
          {['login', 'signup'].map((tab) => (
            <button
              key={tab}
              id={`auth-tab-${tab}`}
              className={mode === tab ? 'auth-tab selected' : 'auth-tab'}
              type="button"
              role="tab"
              aria-selected={mode === tab}
              aria-controls="auth-form-panel"
              onClick={() => {
                setMode(tab);
                setError('');
              }}
            >
              {tab === 'login' ? 'Sign in' : 'Create account'}
            </button>
          ))}
        </div>
        <form
          id="auth-form-panel"
          className="auth-form"
          role="tabpanel"
          aria-labelledby={`auth-tab-${mode}`}
          onSubmit={submit}
        >
          {mode === 'signup' && (
            <div className="field-group">
              <label htmlFor="auth-name">Display name</label>
              <input
                id="auth-name"
                autoComplete="name"
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
              />
            </div>
          )}
          <div className="field-group">
            <label htmlFor="auth-email">Email address</label>
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </div>
          <div className="field-group">
            <label htmlFor="auth-password">Password</label>
            <input
              id="auth-password"
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              minLength={6}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </div>
          {error && <p className="form-feedback error-feedback" role="alert">{error}</p>}
          <button className="primary-button full-width" type="submit" disabled={submitting}>
            {submitting ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
        </form>
      </section>
    </div>
  );
}

function IconClose() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="m6 6 12 12M18 6 6 18" />
    </svg>
  );
}
