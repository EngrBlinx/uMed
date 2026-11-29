import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import './App.css'

// ─── Types ────────────────────────────────────────────────────────────────────

type Hospital = {
  id: string
  name: string
  slug: string
  logoUrl: string | null
}

type Slot = {
  id: string
  doctorId: string
  startsAt: string
  endsAt: string
  doctor: {
    specialty: string
    user: { firstName: string; lastName: string }
  }
}

type Appointment = {
  id: string
  status: string
  reason: string | null
  availabilitySlot: { startsAt: string; endsAt: string }
  doctor: {
    specialty: string
    user: { firstName: string; lastName: string }
  }
}

type AuthUser = {
  id: string
  firstName: string
  lastName: string
  email: string
  role: string
}

type Session = {
  token: string
  user: AuthUser
  hospital: Hospital
  patientId: string | null
  doctorId: string | null
}

// ─── View type ────────────────────────────────────────────────────────────────
// 'landing'   → uMed home  (find hospital OR register hospital)
// 'tenant'    → hospital login/signup page
// 'workspace' → patient dashboard + booking

type View = 'landing' | 'tenant' | 'workspace'

const apiUrl = import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api'

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatTime(value: string) {
  return new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' }).format(new Date(value))
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(value))
}

function toDateInputValue(date: Date) {
  return date.toISOString().slice(0, 10)
}

// ─── App ──────────────────────────────────────────────────────────────────────

function App() {
  const [view, setView] = useState<View>('landing')
  const [session, setSession] = useState<Session | null>(null)
  const [selectedHospital, setSelectedHospital] = useState<Hospital | null>(null)

  // ── Landing state
  const [landingTab, setLandingTab] = useState<'find' | 'register'>('find')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<Hospital[]>([])
  const [searchLoading, setSearchLoading] = useState(false)

  // Hospital registration form
  const [regName, setRegName] = useState('')
  const [regEmail, setRegEmail] = useState('')
  const [regAdminFirst, setRegAdminFirst] = useState('')
  const [regAdminLast, setRegAdminLast] = useState('')
  const [regPassword, setRegPassword] = useState('')

  // ── Tenant auth state
  const [authMode, setAuthMode] = useState<'sign-in' | 'sign-up'>('sign-in')
  const [authFirstName, setAuthFirstName] = useState('')
  const [authLastName, setAuthLastName] = useState('')
  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')

  // ── Workspace state
  const [appointments, setAppointments] = useState<Appointment[]>([])
  const [slots, setSlots] = useState<Slot[]>([])
  const [slotsLoading, setSlotsLoading] = useState(false)
  const [selectedSlot, setSelectedSlot] = useState<Slot | null>(null)
  const [reason, setReason] = useState('')
  const [showDashboard, setShowDashboard] = useState(false)
  const [from, setFrom] = useState(() => toDateInputValue(new Date()))
  const [to, setTo] = useState(() => {
    const d = new Date(); d.setDate(d.getDate() + 7); return toDateInputValue(d)
  })
  const [doctorIdFilter, setDoctorIdFilter] = useState('')

  // ── Shared feedback
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  function clearFeedback() { setNotice(''); setError('') }

  // ─── Hospital search ─────────────────────────────────────────────────────────

  function handleSearchChange(value: string) {
    setSearchQuery(value)
    if (!value.trim()) {
      setSearchResults([])
      setSearchLoading(false)
      return
    }
    setSearchLoading(true)
  }

  useEffect(() => {
    const trimmed = searchQuery.trim()
    if (!trimmed) return

    const controller = new AbortController()
    const params = new URLSearchParams({ q: trimmed })
    fetch(`${apiUrl}/hospitals?${params}`, { signal: controller.signal })
      .then(r => r.ok ? r.json() : [])
      .then(setSearchResults)
      .catch(() => {
        if (!controller.signal.aborted) setSearchResults([])
      })
      .finally(() => {
        if (!controller.signal.aborted) setSearchLoading(false)
      })

    return () => controller.abort()
  }, [searchQuery])

  async function registerHospital(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    clearFeedback()
    const response = await fetch(`${apiUrl}/hospitals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: regName,
        contactEmail: regEmail,
        adminFirstName: regAdminFirst,
        adminLastName: regAdminLast,
        adminPassword: regPassword,
      }),
    })
    const result = await response.json()
    if (!response.ok) { setError(result.error ?? 'Could not register hospital.'); return }
    setNotice(`"${regName}" is registered! Sign in with your admin account below.`)
    setRegName(''); setRegEmail(''); setRegAdminFirst(''); setRegAdminLast(''); setRegPassword('')
    // Find the new hospital so the user can jump straight to it
    const h = await fetch(`${apiUrl}/hospitals/${result.hospital.slug}`).then(r => r.json())
    setSelectedHospital(h)
    setLandingTab('find')
    setAuthMode('sign-in')
    setAuthEmail(regEmail)
    setView('tenant')
  }

  function pickHospital(hospital: Hospital) {
    clearFeedback()
    setSelectedHospital(hospital)
    setAuthMode('sign-in')
    setAuthEmail(''); setAuthPassword('')
    setView('tenant')
  }

  // ─── Tenant auth ─────────────────────────────────────────────────────────────

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    clearFeedback()
    if (!selectedHospital) return
    const response = await fetch(`${apiUrl}/hospitals/${selectedHospital.slug}/auth/sign-in`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: authEmail, password: authPassword }),
    })
    const result = await response.json()
    if (!response.ok) { setError(result.error ?? 'Unable to sign in.'); return }

    const sess: Session = {
      token: result.token,
      user: result.user,
      hospital: result.hospital,
      patientId: result.patientId,
      doctorId: result.doctorId,
    }
    setSession(sess)
    setAuthPassword('')
    clearFeedback()
    setView('workspace')
    if (result.patientId) {
      await loadAppointments(result.token)
      setShowDashboard(true)
    }
    await loadSlots(result.token)
    setNotice(`Welcome back, ${result.user.firstName}. You're signed into ${result.hospital.name}.`)
  }

  async function signUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    clearFeedback()
    if (!selectedHospital) return
    const response = await fetch(`${apiUrl}/hospitals/${selectedHospital.slug}/auth/sign-up`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ firstName: authFirstName, lastName: authLastName, email: authEmail, password: authPassword }),
    })
    const result = await response.json()
    if (!response.ok) { setError(result.error ?? 'Unable to create account.'); return }
    setAuthMode('sign-in')
    setAuthPassword('')
    setNotice('Account created. Sign in to continue.')
  }

  // ─── Workspace ───────────────────────────────────────────────────────────────

  async function loadAppointments(token: string) {
    const response = await fetch(`${apiUrl}/appointments/my`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (response.ok) setAppointments(await response.json())
  }

  async function loadSlots(token: string) {
    setSlotsLoading(true)
    try {
      const params = new URLSearchParams({
        from: new Date(`${from}T00:00:00`).toISOString(),
        to: new Date(`${to}T23:59:59`).toISOString(),
      })
      if (doctorIdFilter.trim()) params.set('doctorId', doctorIdFilter.trim())
      const response = await fetch(`${apiUrl}/appointments/slots?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (response.ok) {
        setSlots(await response.json())
      } else {
        setError('Could not load available slots.')
      }
    } catch {
      setError('We could not reach the booking service.')
    } finally {
      setSlotsLoading(false)
    }
  }

  async function bookAppointment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedSlot || !session) return
    clearFeedback()
    const response = await fetch(`${apiUrl}/appointments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
      body: JSON.stringify({ availabilitySlotId: selectedSlot.id, reason: reason.trim() || undefined }),
    })
    if (!response.ok) {
      const result = await response.json().catch(() => ({}))
      setError(result.error ?? 'That appointment could not be booked.')
      return
    }
    setSelectedSlot(null)
    setReason('')
    setNotice('Appointment booked. Your time is reserved.')
    await loadSlots(session.token)
    if (session.patientId) await loadAppointments(session.token)
  }

  function signOut() {
    setSession(null)
    setAppointments([])
    setSlots([])
    setSelectedSlot(null)
    setShowDashboard(false)
    clearFeedback()
    setView('landing')
  }

  // ─── Render ──────────────────────────────────────────────────────────────────

  if (view === 'landing') {
    return (
      <main className="app-shell">
        <nav className="topbar">
          <a className="brand" href="/" aria-label="uMed home"><span className="brand-mark">u</span><span>uMed</span></a>
          <div className="topbar-status"><span className="status-dot" />Appointments without the waiting room</div>
        </nav>

        <section className="hero-section">
          <div className="hero-copy">
            <p className="eyebrow">Your time matters</p>
            <h1>Care that starts <em>before</em> you arrive.</h1>
            <p className="hero-text">Find your hospital, sign in, and book appointments in seconds.</p>
          </div>
          <div className="hero-note">
            <span className="note-label">The uMed promise</span>
            <p>One clear appointment. No paper slips. No guessing when you will be seen.</p>
          </div>
        </section>

        <section className="auth-panel" aria-labelledby="landing-heading">
          <div className="auth-tabs">
            <button
              className={`auth-tab ${landingTab === 'find' ? 'active' : ''}`}
              type="button"
              onClick={() => { setLandingTab('find'); clearFeedback() }}
            >
              Find my hospital
            </button>
            <button
              className={`auth-tab ${landingTab === 'register' ? 'active' : ''}`}
              type="button"
              onClick={() => { setLandingTab('register'); clearFeedback() }}
            >
              Register a hospital
            </button>
          </div>

          {error && <div className="message error-message" role="alert">{error}</div>}
          {notice && <div className="message success-message" role="status">{notice}</div>}

          {landingTab === 'find' && (
            <div>
              <p className="eyebrow">Patient access</p>
              <h2 id="landing-heading">Search for your hospital</h2>
              <p>Find the hospital you're registered with, then sign into your patient account.</p>
              <label>
                Hospital name
                <input
                  placeholder="e.g. City General"
                  value={searchQuery}
                  onChange={e => handleSearchChange(e.target.value)}
                  autoFocus
                />
              </label>
              {searchLoading && <div className="empty-state"><div className="loader" /><p>Searching...</p></div>}
              {!searchLoading && searchResults.length > 0 && (
                <ul className="hospital-list">
                  {searchResults.map(h => (
                    <li key={h.id}>
                      <button className="hospital-card" type="button" onClick={() => pickHospital(h)}>
                        <strong>{h.name}</strong>
                        <span className="hospital-slug">/{h.slug}</span>
                        <span className="hospital-cta">Sign in →</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {!searchLoading && searchQuery.trim() && searchResults.length === 0 && (
                <p className="search-empty">No hospitals found. Try a different name or ask your hospital to register.</p>
              )}
            </div>
          )}

          {landingTab === 'register' && (
            <div>
              <p className="eyebrow">For hospital administrators</p>
              <h2 id="landing-heading">Register your hospital</h2>
              <p>Create a workspace for your hospital. Patients will search for it by name.</p>
              <form onSubmit={registerHospital}>
                <label>Hospital name<input required placeholder="City General Hospital" value={regName} onChange={e => setRegName(e.target.value)} /></label>
                <label>Contact email<input required type="email" placeholder="admin@hospital.org" value={regEmail} onChange={e => setRegEmail(e.target.value)} /></label>
                <label>Admin first name<input required placeholder="Sam" value={regAdminFirst} onChange={e => setRegAdminFirst(e.target.value)} /></label>
                <label>Admin last name<input required placeholder="Admin" value={regAdminLast} onChange={e => setRegAdminLast(e.target.value)} /></label>
                <label>Admin password<input required minLength={8} type="password" placeholder="At least 8 characters" value={regPassword} onChange={e => setRegPassword(e.target.value)} /></label>
                <button className="primary-button" type="submit">Register hospital <span aria-hidden="true">-&gt;</span></button>
              </form>
            </div>
          )}
        </section>

        <footer><span>uMed / clinic access, made calmer.</span><span>Built for fewer queues.</span></footer>
      </main>
    )
  }

  if (view === 'tenant' && selectedHospital) {
    return (
      <main className="app-shell">
        <nav className="topbar">
          <button className="brand back-link" type="button" onClick={() => { setView('landing'); clearFeedback() }} aria-label="Back to uMed home">
            <span className="brand-mark">u</span><span>uMed</span>
          </button>
          <div className="topbar-status tenant-name">
            <span className="status-dot" />{selectedHospital.name}
          </div>
        </nav>

        <section className="auth-panel" aria-labelledby="auth-heading">
          <div>
            <p className="eyebrow">{selectedHospital.name}</p>
            <h2 id="auth-heading">{authMode === 'sign-in' ? 'Sign in to your patient account' : 'Create your patient account'}</h2>
            <p>{authMode === 'sign-in'
              ? 'Use your credentials to access your appointments at this hospital.'
              : 'Register once, then book appointments without waiting in line.'}</p>
            <button className="auth-switch" type="button" onClick={() => { setAuthMode(authMode === 'sign-in' ? 'sign-up' : 'sign-in'); clearFeedback() }}>
              {authMode === 'sign-in' ? 'New patient? Create an account' : 'Already registered? Sign in'}
            </button>
          </div>

          {error && <div className="message error-message" role="alert">{error}</div>}
          {notice && <div className="message success-message" role="status">{notice}</div>}

          <form onSubmit={authMode === 'sign-in' ? signIn : signUp}>
            {authMode === 'sign-up' && (
              <>
                <label>First name<input required placeholder="Amina" value={authFirstName} onChange={e => setAuthFirstName(e.target.value)} /></label>
                <label>Last name<input required placeholder="Mensah" value={authLastName} onChange={e => setAuthLastName(e.target.value)} /></label>
              </>
            )}
            <label>Email<input required type="email" placeholder="you@example.com" value={authEmail} onChange={e => setAuthEmail(e.target.value)} /></label>
            <label>Password<input required minLength={8} type="password" placeholder="At least 8 characters" value={authPassword} onChange={e => setAuthPassword(e.target.value)} /></label>
            <button className="primary-button" type="submit">
              {authMode === 'sign-in' ? 'Sign in' : 'Create account'} <span aria-hidden="true">-&gt;</span>
            </button>
          </form>
        </section>

        <footer><span>uMed / {selectedHospital.name}</span><span>Signing in as a patient</span></footer>
      </main>
    )
  }

  // ── Workspace view ────────────────────────────────────────────────────────────

  if (view === 'workspace' && session) {
    return (
      <main className="app-shell">
        <nav className="topbar">
          <a className="brand" href="/" aria-label="uMed home"><span className="brand-mark">u</span><span>uMed</span></a>
          <div className="topbar-status tenant-name"><span className="status-dot" />{session.hospital.name}</div>
          <button className="quiet-button" type="button" onClick={() => setShowDashboard(o => !o)}>
            {session.user.firstName} {session.user.lastName}
          </button>
          <button className="quiet-button" type="button" onClick={signOut}>Sign out</button>
        </nav>

        {showDashboard && (
          <section className="dashboard-panel" aria-labelledby="dashboard-heading">
            <div className="dashboard-header">
              <div>
                <p className="eyebrow">Patient dashboard · {session.hospital.name}</p>
                <h2 id="dashboard-heading">Good to see you, {session.user.firstName}.</h2>
              </div>
              <button className="quiet-button" type="button" onClick={() => setShowDashboard(false)}>Close</button>
            </div>
            <div className="dashboard-grid">
              <div className="next-visit">
                {appointments.length > 0 ? (
                  <>
                    <p className="dashboard-label">Next appointment</p>
                    <h3>{formatDate(appointments[0].availabilitySlot.startsAt)}</h3>
                    <strong>{formatTime(appointments[0].availabilitySlot.startsAt)}</strong>
                    <p>Dr. {appointments[0].doctor.user.firstName} {appointments[0].doctor.user.lastName}<br />{appointments[0].doctor.specialty}</p>
                    <span className="appointment-status">{appointments[0].status}</span>
                  </>
                ) : (
                  <>
                    <p className="dashboard-label">Next appointment</p>
                    <h3>No appointment booked</h3>
                    <p>Choose an available time below.</p>
                    <button className="primary-button" type="button" onClick={() => { setShowDashboard(false); document.getElementById('find-heading')?.scrollIntoView({ behavior: 'smooth' }) }}>
                      Find a time <span aria-hidden="true">-&gt;</span>
                    </button>
                  </>
                )}
              </div>
              <div className="appointment-history">
                <div className="history-heading">
                  <p className="dashboard-label">Appointment history</p>
                  <span>{appointments.length} total</span>
                </div>
                {appointments.length === 0
                  ? <p className="history-empty">Your confirmed appointments will appear here.</p>
                  : appointments.map(a => (
                      <div className="history-row" key={a.id}>
                        <div>
                          <strong>{formatDate(a.availabilitySlot.startsAt)} at {formatTime(a.availabilitySlot.startsAt)}</strong>
                          <span>Dr. {a.doctor.user.firstName} {a.doctor.user.lastName}</span>
                        </div>
                        <b>{a.status}</b>
                      </div>
                    ))
                }
              </div>
            </div>
          </section>
        )}

        {error && <div className="message error-message" role="alert">{error}</div>}
        {notice && <div className="message success-message" role="status">{notice}</div>}

        <section className="booking-panel" aria-labelledby="find-heading">
          <div className="panel-heading">
            <div><p className="eyebrow">Book a visit · {session.hospital.name}</p><h2 id="find-heading">Find an available time</h2></div>
            <span className="live-label"><span className="status-dot" />Live</span>
          </div>
          <form className="filters" onSubmit={e => { e.preventDefault(); void loadSlots(session.token) }}>
            <label>From<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
            <label>To<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
            <label className="doctor-filter">Doctor ID <span>(optional)<input placeholder="Paste doctor ID" value={doctorIdFilter} onChange={e => setDoctorIdFilter(e.target.value)} /></span></label>
            <button className="primary-button" type="submit">Search times <span aria-hidden="true">-&gt;</span></button>
          </form>
        </section>

        <section className="results-section">
          <div className="results-heading">
            <div><p className="eyebrow">Availability</p><h2>{slotsLoading ? 'Checking the schedule...' : `${slots.length} times available`}</h2></div>
            <span className="date-range">{formatDate(new Date(`${from}T12:00:00`).toISOString())} – {formatDate(new Date(`${to}T12:00:00`).toISOString())}</span>
          </div>
          {slotsLoading
            ? <div className="empty-state"><div className="loader" /><p>Looking for open times...</p></div>
            : slots.length === 0
              ? <div className="empty-state"><div className="empty-icon">+</div><h3>No open times yet</h3><p>Once a doctor publishes availability it will appear here.</p></div>
              : (
                <div className="slot-grid">
                  {slots.map(slot => (
                    <button
                      className={`slot-card ${selectedSlot?.id === slot.id ? 'selected' : ''}`}
                      key={slot.id}
                      type="button"
                      onClick={() => setSelectedSlot(slot)}
                    >
                      <span>{formatDate(slot.startsAt)}</span>
                      <strong>{formatTime(slot.startsAt)}</strong>
                      <small>Dr. {slot.doctor.user.firstName} {slot.doctor.user.lastName}<br />{slot.doctor.specialty}<i>+</i></small>
                    </button>
                  ))}
                </div>
              )
          }
        </section>

        {selectedSlot && (
          <section id="confirm-panel" className="confirm-panel" aria-labelledby="confirm-heading">
            <div>
              <p className="eyebrow">Selected time</p>
              <h2 id="confirm-heading">{formatDate(selectedSlot.startsAt)}, {formatTime(selectedSlot.startsAt)}</h2>
              <p>Dr. {selectedSlot.doctor.user.firstName} {selectedSlot.doctor.user.lastName}, {selectedSlot.doctor.specialty}</p>
            </div>
            <form onSubmit={bookAppointment}>
              <label>Reason <span>(optional)<input placeholder="e.g. routine check-up" value={reason} onChange={e => setReason(e.target.value)} /></span></label>
              <button className="primary-button" type="submit">Confirm appointment <span aria-hidden="true">-&gt;</span></button>
            </form>
          </section>
        )}

        <footer><span>uMed / {session.hospital.name}</span><span>Built for fewer queues.</span></footer>
      </main>
    )
  }

  return null
}

export default App
