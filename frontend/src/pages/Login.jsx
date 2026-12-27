import { useState } from 'react'
import { api, setToken } from '../api'
import Signup from './Signup'

/**
 * Login screen. When no account exists yet (first start) it becomes
 * "Create admin account" instead. "Create an account" opens the email sign-up.
 */
export default function Login({ status, onLoggedIn }) {
  const [signup, setSignup] = useState(false)
  if (signup) return <Signup onBack={() => setSignup(false)} />
  return <LoginForm status={status} onLoggedIn={onLoggedIn} onSignup={() => setSignup(true)} />
}

function LoginForm({ status, onLoggedIn, onSignup }) {
  const setup = status?.setup_needed
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setError(null)
    if (!username.trim() || !password) return setError(setup ? 'Enter a username and password' : 'Enter your username (or email) and password')
    if (setup && password !== confirm) return setError('The two passwords do not match')
    setBusy(true)
    try {
      const res = setup ? await api.setup(username.trim(), password) : await api.login(username.trim(), password)
      setToken(res.token)
      onLoggedIn(res.user)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const useDemo = () => {
    setUsername(status.demo_login.username)
    setPassword(status.demo_login.password)
  }

  return (
    <div className="auth">
      <form className="auth__card" onSubmit={submit} noValidate>
        <div className="auth__brand">
          <svg viewBox="0 0 24 24" className="auth__logo"><path d="M12 2C9 6.5 6 10 6 14a6 6 0 0 0 12 0c0-4-3-7.5-6-12z" /></svg>
          <div>
            <div className="auth__name">AquaSense</div>
            <div className="muted small">Smart water tank monitoring</div>
          </div>
        </div>

        <h1 className="auth__title">{setup ? 'Create admin account' : 'Welcome back'}</h1>
        <p className="muted small auth__sub">
          {setup
            ? 'This is the first start. The account you create now can change settings and add family members.'
            : 'Log in to see your tank.'}
        </p>

        <label className="field">
          <span className="field__label">{setup ? 'Username' : 'Username or email'}</span>
          <div className="field__input">
            <input autoComplete="username" autoCapitalize="none" spellCheck="false" value={username}
              onChange={(e) => { setUsername(e.target.value); setError(null) }} placeholder={setup ? 'e.g. barath' : 'barath or you@gmail.com'} />
          </div>
        </label>

        <label className="field">
          <span className="field__label">Password</span>
          <div className="field__input">
            <input type={show ? 'text' : 'password'} autoComplete={setup ? 'new-password' : 'current-password'}
              value={password} onChange={(e) => { setPassword(e.target.value); setError(null) }}
              placeholder={setup ? 'At least 6 characters' : ''} />
            <button type="button" className="field__eye" aria-label={show ? 'Hide password' : 'Show password'}
              aria-pressed={show} onClick={() => setShow(!show)}>
              <svg viewBox="0 0 24 24">{show
                ? <><path d="M3 3l18 18" /><path d="M10.6 6.1A9.7 9.7 0 0 1 12 6c5 0 9 6 9 6a17 17 0 0 1-3.2 3.8M6.6 6.6C4.3 8.1 3 12 3 12s4 6 9 6a9 9 0 0 0 4.4-1.1" /></>
                : <><path d="M3 12s4-6 9-6 9 6 9 6-4 6-9 6-9-6-9-6z" /><circle cx="12" cy="12" r="2.5" /></>}</svg>
            </button>
          </div>
        </label>

        {setup && (
          <label className="field">
            <span className="field__label">Confirm password</span>
            <div className="field__input">
              <input type={show ? 'text' : 'password'} autoComplete="new-password" value={confirm}
                onChange={(e) => { setConfirm(e.target.value); setError(null) }} />
            </div>
          </label>
        )}

        <div aria-live="polite" aria-atomic="true">
          {error && <div className="alert alert--danger">{error}</div>}
        </div>

        <button className="btn" disabled={busy}>
          {busy ? 'Please wait…' : setup ? 'Create account' : 'Log in'}
        </button>

        {status?.signup_enabled && (
          <p className="muted small center">New here? <button type="button" className="link" onClick={onSignup}>Create an account</button></p>
        )}

        {status?.demo_login && (
          <div className="auth__demo">
            <span className="muted small">Public demo: <b>{status.demo_login.username}</b> / <b>{status.demo_login.password}</b></span>
            <button type="button" className="link" onClick={useDemo}>Fill in</button>
          </div>
        )}
      </form>
      <p className="muted small center auth__foot">AquaSense v{status?.version || '2.1'} · Passwords are stored encrypted (PBKDF2)</p>
    </div>
  )
}
