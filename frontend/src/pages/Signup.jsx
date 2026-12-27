import { useEffect, useState } from 'react'
import { api } from '../api'

/**
 * Create an account with email verification (OTP):
 *   1. type your Gmail -> the server emails a 6-digit code
 *   2. type the code + choose username and password
 *   3. account created, waits until the admin approves it
 */
export default function Signup({ onBack }) {
  const [step, setStep] = useState('email')          // 'email' | 'code' | 'done'
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState(null)
  const [info, setInfo] = useState(null)
  const [busy, setBusy] = useState(false)
  const [wait, setWait] = useState(0)                // seconds until "Send again" works

  useEffect(() => {
    if (wait <= 0) return
    const t = setTimeout(() => setWait(wait - 1), 1000)
    return () => clearTimeout(t)
  }, [wait])

  const sendCode = async (e) => {
    e?.preventDefault()
    setError(null); setInfo(null)
    if (!email.trim()) return setError('Enter your email address')
    setBusy(true)
    try {
      const res = await api.signupRequest(email.trim())
      setEmail(res.email)
      setStep('code')
      setWait(res.resend_seconds)
      setInfo(`We sent a 6-digit code to ${res.email}. It works for ${res.expires_minutes} minutes — check Spam too.`)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const create = async (e) => {
    e.preventDefault()
    setError(null)
    if (!/^\d{6}$/.test(code.trim())) return setError('Enter the 6-digit code from the email')
    if (!username.trim() || !password) return setError('Choose a username and password')
    if (password !== confirm) return setError('The two passwords do not match')
    setBusy(true)
    try {
      await api.signupVerify({ email, code: code.trim(), username: username.trim(), password })
      setStep('done')
    } catch (err) {
      setError(err.message)
      // the code is gone after too many tries or when expired -> start again
      if (/new one/.test(err.message)) setCode('')
    } finally {
      setBusy(false)
    }
  }

  const clear = (setter) => (e) => { setter(e.target.value); setError(null) }

  return (
    <div className="auth">
      <form className="auth__card" onSubmit={step === 'email' ? sendCode : create} noValidate>
        <div className="auth__brand">
          <svg viewBox="0 0 24 24" className="auth__logo"><path d="M12 2C9 6.5 6 10 6 14a6 6 0 0 0 12 0c0-4-3-7.5-6-12z" /></svg>
          <div>
            <div className="auth__name">AquaSense</div>
            <div className="muted small">Smart water tank monitoring</div>
          </div>
        </div>

        {step !== 'done' && (
          <ol className="steps" aria-label="Sign-up steps">
            <li className={step === 'email' ? 'is-on' : 'is-done'}>Email</li>
            <li className={step === 'code' ? 'is-on' : ''}>Verify &amp; account</li>
            <li>Approval</li>
          </ol>
        )}

        {step === 'email' && <>
          <h1 className="auth__title">Create an account</h1>
          <p className="muted small auth__sub">Enter your Gmail. We'll email you a code to check it's really you.</p>
          <label className="field">
            <span className="field__label">Email</span>
            <div className="field__input">
              <input type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck="false"
                value={email} onChange={clear(setEmail)} placeholder="yourname@gmail.com" />
            </div>
          </label>
        </>}

        {step === 'code' && <>
          <h1 className="auth__title">Check your email</h1>
          <p className="muted small auth__sub">
            Code sent to <b>{email}</b> · <button type="button" className="link" onClick={() => { setStep('email'); setCode(''); setInfo(null); setError(null) }}>Change</button>
          </p>
          <label className="field">
            <span className="field__label">6-digit code</span>
            <div className="field__input">
              <input className="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
                value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '')); setError(null) }} placeholder="••••••" />
            </div>
          </label>
          <div className="resend muted small">
            Didn't get it?{' '}
            {wait > 0 ? <span>Send again in {wait} s</span>
              : <button type="button" className="link" disabled={busy} onClick={sendCode}>Send again</button>}
          </div>
          <label className="field">
            <span className="field__label">Choose a username</span>
            <div className="field__input">
              <input autoComplete="username" autoCapitalize="none" spellCheck="false" value={username}
                onChange={clear(setUsername)} placeholder="3–30 letters or numbers" />
            </div>
          </label>
          <label className="field">
            <span className="field__label">Password</span>
            <div className="field__input">
              <input type="password" autoComplete="new-password" value={password} onChange={clear(setPassword)} placeholder="At least 6 characters" />
            </div>
          </label>
          <label className="field">
            <span className="field__label">Confirm password</span>
            <div className="field__input">
              <input type="password" autoComplete="new-password" value={confirm} onChange={clear(setConfirm)} />
            </div>
          </label>
        </>}

        {step === 'done' && (
          <div className="done">
            <div className="done__icon" aria-hidden="true">✓</div>
            <h1 className="auth__title">Account created</h1>
            <p className="muted">Your email is verified. The admin now needs to approve your account — after that you can log in with <b>{username}</b> or <b>{email}</b>.</p>
          </div>
        )}

        <div aria-live="polite" aria-atomic="true">
          {error ? <div className="alert alert--danger">{error}</div>
            : info && step === 'code' && <div className="alert alert--ok">{info}</div>}
        </div>

        {step === 'done'
          ? <button type="button" className="btn" onClick={onBack}>Back to log in</button>
          : <button className="btn" disabled={busy}>
              {busy ? 'Please wait…' : step === 'email' ? 'Send code' : 'Create account'}
            </button>}

        {step !== 'done' && (
          <p className="muted small center">Already have an account? <button type="button" className="link" onClick={onBack}>Log in</button></p>
        )}
      </form>
    </div>
  )
}
