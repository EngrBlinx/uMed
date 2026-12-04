import { useState } from 'react'
import type { FormEvent } from 'react'
import './App.css'

// ─── Types ────────────────────────────────────────────────────────────────────

type UserRole = 'PATIENT' | 'DOCTOR' | 'STAFF' | 'ADMIN'

type Hospital = {
  id: string
  name: string
  slug: string
  logoUrl: string | null
}

type HospitalChoice = Hospital & {
  role: UserRole
  isSuperAdmin: boolean
}

type PermissionDef = {
  id: string
  key: string
  label: string
  description: string
  category: string
}

type Department = {
  id: string
  name: string
  description: string | null
  createdAt: string
  _count: { users: number }
  permissions: Array<{ id: string; key: string; label: string; category: string }>
}

type Specialty = {
  id: string
  name: string
  description: string | null
  _count: { users: number; patients: number }
}

type AuthUser = {
  id: string
  firstName: string
  lastName: string
  email: string
  role: UserRole
  isSuperAdmin: boolean
  specialty: { id: string; name: string } | null
  department: { id: string; name: string } | null
  permissions: string[]
}

type Session = {
  token: string
  user: AuthUser
  hospital: Hospital
  patientId: string | null
  doctorId: string | null
}

type StaffMember = {
  id: string
  firstName: string
  lastName: string
  email: string
  role: UserRole
  isSuperAdmin: boolean
  departmentId: string | null
  specialtyId: string | null
  department: { id: string; name: string } | null
  specialty: { id: string; name: string } | null
  doctor: { id: string } | null
  createdAt: string
}

type DoctorRecord = {
  id: string
  bio: string | null
  specialty: { id: string; name: string } | null
  user: {
    id: string
    firstName: string
    lastName: string
    email: string
    department: { id: string; name: string } | null
  }
}

type SpecialtyTransfer = {
  id: string
  fromSpecialty: { id: string; name: string } | null
  toSpecialty: { id: string; name: string }
  transferredBy: { id: string; firstName: string; lastName: string }
  reason: string | null
  createdAt: string
}

type PatientRecord = {
  id: string
  specialtyId: string | null
  isCheckedIn: boolean
  checkedInAt: string | null
  checkInNotes: string | null
  createdAt: string
  user: { id: string; firstName: string; lastName: string; email: string }
  specialty: { id: string; name: string } | null
  specialtyTransfers: SpecialtyTransfer[]
}

type Slot = {
  id: string
  doctorId: string
  startsAt: string
  endsAt: string
  doctor: {
    specialty: { id: string; name: string } | null
    user: {
      firstName: string
      lastName: string
      department: { id: string; name: string } | null
    }
  }
}

type PatientAppointment = {
  id: string
  status: string
  reason: string | null
  availabilitySlot: { startsAt: string; endsAt: string }
  doctor: {
    specialty: { id: string; name: string } | null
    user: {
      firstName: string
      lastName: string
      department: { id: string; name: string } | null
    }
  }
}

type QueueAppointment = {
  id: string
  status: string
  reason: string | null
  availabilitySlot: { startsAt: string; endsAt: string }
  patient: {
    id: string
    specialty: { id: string; name: string } | null
    user: { firstName: string; lastName: string; email: string }
  }
  doctor: {
    specialty: { id: string; name: string } | null
    user: { firstName: string; lastName: string }
  }
}

type View = 'landing' | 'select-hospital' | 'workspace'
type StaffTab = 'admin' | 'intake' | 'queue' | 'slots'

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

function formatDoctorSubtitle(
  specialty: { name: string } | null | undefined,
  department: { name: string } | null | undefined
) {
  if (specialty && department) return `${department.name} · ${specialty.name}`
  if (specialty) return specialty.name
  if (department) return department.name
  return 'General'
}

function hasPerm(user: AuthUser, key: string): boolean {
  return user.isSuperAdmin || user.permissions.includes(key)
}

function hasAnyPerm(user: AuthUser, keys: string[]): boolean {
  return user.isSuperAdmin || keys.some(k => user.permissions.includes(k))
}

function defaultTabForUser(user: AuthUser): StaffTab {
  if (hasAnyPerm(user, ['department:manage', 'specialty:manage', 'user:manage'])) return 'admin'
  if (hasPerm(user, 'patient:create')) return 'intake'
  if (hasAnyPerm(user, ['patient:read', 'patient:read_all', 'patient:transfer_specialty', 'appointment:manage'])) {
    return 'queue'
  }
  if (hasPerm(user, 'slot:manage')) return 'slots'
  return 'queue'
}

async function readJsonSafe(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

function extractError(payload: unknown, fallback: string): string {
  if (payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string') {
    return payload.error
  }
  return fallback
}

// ─── App ──────────────────────────────────────────────────────────────────────

function App() {
  const [view, setView] = useState<View>('landing')
  const [session, setSession] = useState<Session | null>(null)
  const [activeTab, setActiveTab] = useState<StaffTab>('admin')

  // ── Landing state (Sign in / Register a hospital ONLY)
  const [landingTab, setLandingTab] = useState<'sign-in' | 'register'>('sign-in')
  const [signInEmail, setSignInEmail] = useState('')
  const [signInPassword, setSignInPassword] = useState('')

  // ── Hospital registration form
  const [regName, setRegName] = useState('')
  const [regEmail, setRegEmail] = useState('')
  const [regAdminFirst, setRegAdminFirst] = useState('')
  const [regAdminLast, setRegAdminLast] = useState('')
  const [regPassword, setRegPassword] = useState('')

  // ── Multi-hospital selection state
  const [selectionToken, setSelectionToken] = useState('')
  const [hospitalChoices, setHospitalChoices] = useState<HospitalChoice[]>([])

  // ── Patient booking & appointments state
  const [patientAppointments, setPatientAppointments] = useState<PatientAppointment[]>([])
  const [slots, setSlots] = useState<Slot[]>([])
  const [slotsLoading, setSlotsLoading] = useState(false)
  const [selectedSlot, setSelectedSlot] = useState<Slot | null>(null)
  const [reason, setReason] = useState('')
  const [from, setFrom] = useState(() => toDateInputValue(new Date()))
  const [to, setTo] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() + 14)
    return toDateInputValue(d)
  })
  const [doctorIdFilter, setDoctorIdFilter] = useState('')

  // ── Hospital data
  const [permissionCatalog, setPermissionCatalog] = useState<PermissionDef[]>([])
  const [departments, setDepartments] = useState<Department[]>([])
  const [specialties, setSpecialties] = useState<Specialty[]>([])
  const [staffList, setStaffList] = useState<StaffMember[]>([])
  const [doctors, setDoctors] = useState<DoctorRecord[]>([])
  const [patients, setPatients] = useState<PatientRecord[]>([])
  const [queueAppointments, setQueueAppointments] = useState<QueueAppointment[]>([])

  // ── Admin: Department CRUD form
  const [editingDeptId, setEditingDeptId] = useState<string | null>(null)
  const [deptName, setDeptName] = useState('')
  const [deptDescription, setDeptDescription] = useState('')
  const [deptPermKeys, setDeptPermKeys] = useState<string[]>([])

  // ── Admin: Specialty CRUD form
  const [editingSpecId, setEditingSpecId] = useState<string | null>(null)
  const [specName, setSpecName] = useState('')
  const [specDescription, setSpecDescription] = useState('')

  // ── Admin: Staff Create / Edit form
  const [editingStaffId, setEditingStaffId] = useState<string | null>(null)
  const [staffFirstName, setStaffFirstName] = useState('')
  const [staffLastName, setStaffLastName] = useState('')
  const [staffEmail, setStaffEmail] = useState('')
  const [staffPassword, setStaffPassword] = useState('')
  const [staffRole, setStaffRole] = useState<'DOCTOR' | 'STAFF'>('STAFF')
  const [staffDepartmentId, setStaffDepartmentId] = useState('')
  const [staffSpecialtyId, setStaffSpecialtyId] = useState('')

  // ── Intake & Check-In state (patient:create)
  const [patFirstName, setPatFirstName] = useState('')
  const [patLastName, setPatLastName] = useState('')
  const [patEmail, setPatEmail] = useState('')
  const [patPassword, setPatPassword] = useState('')
  const [patSpecialtyId, setPatSpecialtyId] = useState('')
  const [patCheckInNow, setPatCheckInNow] = useState(true)
  const [patCheckInNotes, setPatCheckInNotes] = useState('')

  // Existing patient check-in state
  const [checkInPatientId, setCheckInPatientId] = useState('')
  const [checkInSpecialtyId, setCheckInSpecialtyId] = useState('')
  const [checkInNotes, setCheckInNotes] = useState('')

  // ── Queue & Specialty Transfer state
  const [queueSpecialtyFilter, setQueueSpecialtyFilter] = useState('')
  const [transferTargets, setTransferTargets] = useState<Record<string, string>>({})
  const [transferReasons, setTransferReasons] = useState<Record<string, string>>({})

  // ── Slot creation form (slot:manage)
  const [slotDoctorId, setSlotDoctorId] = useState('')
  const [slotDate, setSlotDate] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() + 1)
    return toDateInputValue(d)
  })
  const [slotStartTime, setSlotStartTime] = useState('09:00')
  const [slotEndTime, setSlotEndTime] = useState('09:30')

  // ── Shared feedback
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  function clearFeedback() {
    setNotice('')
    setError('')
  }

  // ─── Data loaders (permission-gated, tenant-scoped via JWT) ──────────────────

  async function loadPermissionCatalog(token: string) {
    const response = await fetch(`${apiUrl}/hospitals/me/permissions`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (response.ok) setPermissionCatalog((await response.json()) as PermissionDef[])
  }

  async function loadDepartments(token: string) {
    const response = await fetch(`${apiUrl}/hospitals/me/departments`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (response.ok) {
      const list = (await response.json()) as Department[]
      setDepartments(list)
      setStaffDepartmentId(prev => (prev && list.some(d => d.id === prev) ? prev : (list[0]?.id ?? '')))
    }
  }

  async function loadSpecialties(token: string) {
    const response = await fetch(`${apiUrl}/hospitals/me/specialties`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (response.ok) setSpecialties((await response.json()) as Specialty[])
  }

  async function loadStaff(token: string) {
    const response = await fetch(`${apiUrl}/hospitals/me/staff`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (response.ok) setStaffList((await response.json()) as StaffMember[])
  }

  async function loadDoctors(token: string) {
    const response = await fetch(`${apiUrl}/hospitals/me/doctors`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (response.ok) {
      const list = (await response.json()) as DoctorRecord[]
      setDoctors(list)
      setSlotDoctorId(prev => (prev && list.some(d => d.id === prev) ? prev : (list[0]?.id ?? '')))
    }
  }

  async function loadPatients(token: string, specialtyFilter = queueSpecialtyFilter) {
    const params = new URLSearchParams()
    if (specialtyFilter.trim()) params.set('specialtyId', specialtyFilter.trim())
    const query = params.toString()
    const response = await fetch(`${apiUrl}/hospitals/me/patients${query ? `?${query}` : ''}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (response.ok) {
      const list = (await response.json()) as PatientRecord[]
      setPatients(list)
      setCheckInPatientId(prev => (prev && list.some(p => p.id === prev) ? prev : (list[0]?.id ?? '')))
    }
  }

  async function loadPatientAppointments(token: string) {
    const response = await fetch(`${apiUrl}/appointments/my`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (response.ok) setPatientAppointments((await response.json()) as PatientAppointment[])
  }

  async function loadQueueAppointments(token: string) {
    const response = await fetch(`${apiUrl}/appointments/queue`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (response.ok) setQueueAppointments((await response.json()) as QueueAppointment[])
  }

  async function loadSlots(token: string, filterDoctorId = doctorIdFilter) {
    setSlotsLoading(true)
    try {
      const params = new URLSearchParams({
        from: new Date(`${from}T00:00:00`).toISOString(),
        to: new Date(`${to}T23:59:59`).toISOString(),
      })
      if (filterDoctorId.trim()) params.set('doctorId', filterDoctorId.trim())
      const response = await fetch(`${apiUrl}/appointments/slots?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (response.ok) {
        setSlots((await response.json()) as Slot[])
      } else {
        setError('Could not load available slots.')
      }
    } catch {
      setError('We could not reach the booking service.')
    } finally {
      setSlotsLoading(false)
    }
  }

  async function enterWorkspace(sess: Session, welcomeMessage?: string) {
    setSession(sess)
    setView('workspace')
    clearFeedback()

    const { user } = sess
    if (user.role === 'PATIENT') {
      await Promise.all([
        loadPatientAppointments(sess.token),
        loadDoctors(sess.token),
        loadSlots(sess.token, ''),
      ])
      if (welcomeMessage) setNotice(welcomeMessage)
      return
    }

    setActiveTab(defaultTabForUser(user))

    const loaders: Promise<void>[] = [loadSpecialties(sess.token), loadDoctors(sess.token)]
    if (hasAnyPerm(user, ['department:manage', 'user:manage'])) {
      loaders.push(loadPermissionCatalog(sess.token), loadDepartments(sess.token))
    }
    if (hasPerm(user, 'user:manage')) {
      loaders.push(loadStaff(sess.token))
    }
    if (hasAnyPerm(user, ['patient:read', 'patient:read_all'])) {
      loaders.push(loadPatients(sess.token, ''))
    }
    if (hasAnyPerm(user, ['patient:read', 'patient:read_all', 'patient:create', 'appointment:manage'])) {
      loaders.push(loadQueueAppointments(sess.token))
    }
    if (hasPerm(user, 'slot:manage')) {
      loaders.push(loadSlots(sess.token, sess.doctorId ?? ''))
    }

    await Promise.all(loaders)
    if (welcomeMessage) setNotice(welcomeMessage)
  }

  // ─── Auth & hospital registration ────────────────────────────────────────────

  async function handleSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    clearFeedback()
    setIsSubmitting(true)
    try {
      const response = await fetch(`${apiUrl}/auth/sign-in`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: signInEmail, password: signInPassword }),
      })
      const payload = await readJsonSafe(response)
      if (!response.ok) {
        setError(extractError(payload, `Unable to sign in (HTTP ${response.status}).`))
        return
      }

      const data = payload as Record<string, unknown>
      if (data?.requiresHospitalSelection === true) {
        setSelectionToken(String(data.selectionToken ?? ''))
        setHospitalChoices((data.hospitals as HospitalChoice[]) ?? [])
        setSignInPassword('')
        setView('select-hospital')
        return
      }

      const sess: Session = {
        token: data.token as string,
        user: data.user as AuthUser,
        hospital: data.hospital as Hospital,
        patientId: (data.patientId as string | null) ?? null,
        doctorId: (data.doctorId as string | null) ?? null,
      }
      setSignInPassword('')
      await enterWorkspace(sess, `Welcome back, ${sess.user.firstName}.`)
    } catch {
      setError(`Could not reach the server at ${apiUrl}.`)
    } finally {
      setIsSubmitting(false)
    }
  }

  async function chooseHospital(hospitalId: string) {
    clearFeedback()
    setIsSubmitting(true)
    try {
      const response = await fetch(`${apiUrl}/auth/select-hospital`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ selectionToken, hospitalId }),
      })
      const payload = await readJsonSafe(response)
      if (!response.ok) {
        setError(extractError(payload, `Unable to sign into hospital (HTTP ${response.status}).`))
        return
      }

      const data = payload as Record<string, unknown>
      const sess: Session = {
        token: data.token as string,
        user: data.user as AuthUser,
        hospital: data.hospital as Hospital,
        patientId: (data.patientId as string | null) ?? null,
        doctorId: (data.doctorId as string | null) ?? null,
      }
      setSelectionToken('')
      setHospitalChoices([])
      await enterWorkspace(sess, `Signed into ${sess.hospital.name}.`)
    } catch {
      setError(`Could not reach the server at ${apiUrl}.`)
    } finally {
      setIsSubmitting(false)
    }
  }

  async function registerHospital(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    clearFeedback()
    setIsSubmitting(true)
    try {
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
      const payload = await readJsonSafe(response)
      if (!response.ok) {
        setError(extractError(payload, `Could not register hospital (HTTP ${response.status}).`))
        return
      }

      const data = payload as Record<string, unknown>
      const sess: Session = {
        token: data.token as string,
        user: data.user as AuthUser,
        hospital: data.hospital as Hospital,
        patientId: null,
        doctorId: null,
      }
      setRegName('')
      setRegEmail('')
      setRegAdminFirst('')
      setRegAdminLast('')
      setRegPassword('')
      await enterWorkspace(
        sess,
        `${sess.hospital.name} is registered. You are signed in as Super Admin — create departments, specialties, and staff below.`
      )
    } catch {
      setError(`Could not reach the server at ${apiUrl}.`)
    } finally {
      setIsSubmitting(false)
    }
  }

  function signOut() {
    setSession(null)
    setPatientAppointments([])
    setQueueAppointments([])
    setPermissionCatalog([])
    setDepartments([])
    setSpecialties([])
    setStaffList([])
    setDoctors([])
    setPatients([])
    setSlots([])
    setSelectedSlot(null)
    setSelectionToken('')
    setHospitalChoices([])
    setEditingDeptId(null)
    setEditingSpecId(null)
    setEditingStaffId(null)
    clearFeedback()
    setLandingTab('sign-in')
    setView('landing')
  }

  // ─── Patient actions ─────────────────────────────────────────────────────────

  async function bookAppointment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedSlot || !session) return
    clearFeedback()
    setIsSubmitting(true)
    try {
      const response = await fetch(`${apiUrl}/appointments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
        body: JSON.stringify({ availabilitySlotId: selectedSlot.id, reason: reason.trim() || undefined }),
      })
      const payload = await readJsonSafe(response)
      if (!response.ok) {
        setError(extractError(payload, `That appointment could not be booked (HTTP ${response.status}).`))
        return
      }
      setSelectedSlot(null)
      setReason('')
      setNotice('Appointment booked. Your time is reserved.')
      await Promise.all([loadSlots(session.token), loadPatientAppointments(session.token)])
    } catch {
      setError('Could not reach the server. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  // ─── Admin: Department CRUD ──────────────────────────────────────────────────

  function toggleDeptPermission(key: string) {
    setDeptPermKeys(prev => (prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]))
  }

  function startEditDepartment(dept: Department) {
    setEditingDeptId(dept.id)
    setDeptName(dept.name)
    setDeptDescription(dept.description ?? '')
    setDeptPermKeys(dept.permissions.map(p => p.key))
  }

  function resetDepartmentForm() {
    setEditingDeptId(null)
    setDeptName('')
    setDeptDescription('')
    setDeptPermKeys([])
  }

  async function saveDepartment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!session) return
    clearFeedback()
    setIsSubmitting(true)
    try {
      const isEdit = Boolean(editingDeptId)
      const url = isEdit
        ? `${apiUrl}/hospitals/me/departments/${editingDeptId}`
        : `${apiUrl}/hospitals/me/departments`
      const response = await fetch(url, {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
        body: JSON.stringify({
          name: deptName,
          description: deptDescription.trim() || undefined,
          permissionKeys: deptPermKeys,
        }),
      })
      const payload = await readJsonSafe(response)
      if (!response.ok) {
        setError(extractError(payload, `Could not save department (HTTP ${response.status}).`))
        return
      }
      setNotice(isEdit ? 'Department updated.' : 'Department created.')
      resetDepartmentForm()
      await loadDepartments(session.token)
    } catch {
      setError('Could not reach the server. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function deleteDepartment(departmentId: string) {
    if (!session) return
    clearFeedback()
    try {
      const response = await fetch(`${apiUrl}/hospitals/me/departments/${departmentId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${session.token}` },
      })
      if (!response.ok) {
        const payload = await readJsonSafe(response)
        setError(extractError(payload, 'Could not delete department.'))
        return
      }
      if (editingDeptId === departmentId) resetDepartmentForm()
      setNotice('Department deleted.')
      await loadDepartments(session.token)
    } catch {
      setError('Could not reach the server.')
    }
  }

  // ─── Admin: Specialty CRUD ───────────────────────────────────────────────────

  function startEditSpecialty(spec: Specialty) {
    setEditingSpecId(spec.id)
    setSpecName(spec.name)
    setSpecDescription(spec.description ?? '')
  }

  function resetSpecialtyForm() {
    setEditingSpecId(null)
    setSpecName('')
    setSpecDescription('')
  }

  async function saveSpecialty(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!session) return
    clearFeedback()
    setIsSubmitting(true)
    try {
      const isEdit = Boolean(editingSpecId)
      const url = isEdit
        ? `${apiUrl}/hospitals/me/specialties/${editingSpecId}`
        : `${apiUrl}/hospitals/me/specialties`
      const response = await fetch(url, {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
        body: JSON.stringify({
          name: specName,
          description: specDescription.trim() || undefined,
        }),
      })
      const payload = await readJsonSafe(response)
      if (!response.ok) {
        setError(extractError(payload, `Could not save specialty (HTTP ${response.status}).`))
        return
      }
      setNotice(isEdit ? 'Specialty updated.' : 'Specialty created.')
      resetSpecialtyForm()
      await loadSpecialties(session.token)
    } catch {
      setError('Could not reach the server. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function deleteSpecialty(specialtyId: string) {
    if (!session) return
    clearFeedback()
    try {
      const response = await fetch(`${apiUrl}/hospitals/me/specialties/${specialtyId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${session.token}` },
      })
      if (!response.ok) {
        const payload = await readJsonSafe(response)
        setError(extractError(payload, 'Could not delete specialty.'))
        return
      }
      if (editingSpecId === specialtyId) resetSpecialtyForm()
      setNotice('Specialty deleted.')
      await Promise.all([loadSpecialties(session.token), loadStaff(session.token)])
    } catch {
      setError('Could not reach the server.')
    }
  }

  // ─── Admin: Staff Create & Edit ──────────────────────────────────────────────

  function startEditStaff(member: StaffMember) {
    setEditingStaffId(member.id)
    setStaffFirstName(member.firstName)
    setStaffLastName(member.lastName)
    setStaffEmail(member.email)
    setStaffPassword('')
    setStaffRole(member.role === 'DOCTOR' ? 'DOCTOR' : 'STAFF')
    setStaffDepartmentId(member.departmentId ?? departments[0]?.id ?? '')
    setStaffSpecialtyId(member.specialtyId ?? '')
  }

  function resetStaffForm() {
    setEditingStaffId(null)
    setStaffFirstName('')
    setStaffLastName('')
    setStaffEmail('')
    setStaffPassword('')
    setStaffRole('STAFF')
    setStaffDepartmentId(departments[0]?.id ?? '')
    setStaffSpecialtyId('')
  }

  async function saveStaffUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!session) return
    clearFeedback()
    setIsSubmitting(true)
    try {
      const isEdit = Boolean(editingStaffId)
      const url = isEdit
        ? `${apiUrl}/hospitals/me/staff/${editingStaffId}`
        : `${apiUrl}/hospitals/me/staff`

      const body = isEdit
        ? {
            firstName: staffFirstName,
            lastName: staffLastName,
            departmentId: staffDepartmentId || undefined,
            specialtyId: staffSpecialtyId || null,
            role: staffRole,
          }
        : {
            firstName: staffFirstName,
            lastName: staffLastName,
            email: staffEmail,
            password: staffPassword,
            role: staffRole,
            departmentId: staffDepartmentId,
            specialtyId: staffSpecialtyId || undefined,
          }

      const response = await fetch(url, {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
        body: JSON.stringify(body),
      })
      const payload = await readJsonSafe(response)
      if (!response.ok) {
        setError(extractError(payload, `Could not save staff user (HTTP ${response.status}).`))
        return
      }
      setNotice(isEdit ? 'Staff account updated.' : 'Hospital staff account created.')
      resetStaffForm()
      await Promise.all([loadStaff(session.token), loadDepartments(session.token), loadDoctors(session.token)])
    } catch {
      setError('Could not reach the server. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  // ─── Patient Check-In & Specialty Transfers ──────────────────────────────────

  async function createPatient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!session) return
    clearFeedback()
    setIsSubmitting(true)
    try {
      const response = await fetch(`${apiUrl}/hospitals/me/patients`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
        body: JSON.stringify({
          firstName: patFirstName,
          lastName: patLastName,
          email: patEmail,
          password: patPassword,
          specialtyId: patSpecialtyId || undefined,
          checkInNow: patCheckInNow,
          checkInNotes: patCheckInNotes.trim() || undefined,
        }),
      })
      const payload = await readJsonSafe(response)
      if (!response.ok) {
        setError(extractError(payload, `Could not register patient (HTTP ${response.status}).`))
        return
      }
      setPatFirstName('')
      setPatLastName('')
      setPatEmail('')
      setPatPassword('')
      setPatSpecialtyId('')
      setPatCheckInNotes('')
      setNotice(patCheckInNow ? 'Patient registered and checked in.' : 'Patient registered.')
      if (hasAnyPerm(session.user, ['patient:read', 'patient:read_all'])) {
        await loadPatients(session.token)
      }
    } catch {
      setError('Could not reach the server. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function checkInExistingPatient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!session || !checkInPatientId) return
    clearFeedback()
    setIsSubmitting(true)
    try {
      const response = await fetch(`${apiUrl}/hospitals/me/patients/${checkInPatientId}/check-in`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
        body: JSON.stringify({
          specialtyId: checkInSpecialtyId || undefined,
          notes: checkInNotes.trim() || undefined,
        }),
      })
      const payload = await readJsonSafe(response)
      if (!response.ok) {
        setError(extractError(payload, `Could not check in patient (HTTP ${response.status}).`))
        return
      }
      setCheckInNotes('')
      setNotice('Patient checked in.')
      await loadPatients(session.token)
    } catch {
      setError('Could not reach the server. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function transferPatientSpecialty(patientId: string, toSpecialtyId: string) {
    if (!session || !toSpecialtyId) return
    clearFeedback()
    setIsSubmitting(true)
    try {
      const response = await fetch(`${apiUrl}/hospitals/me/patients/${patientId}/transfer-specialty`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
        body: JSON.stringify({
          toSpecialtyId,
          reason: transferReasons[patientId]?.trim() || undefined,
        }),
      })
      const payload = await readJsonSafe(response)
      if (!response.ok) {
        setError(extractError(payload, `Could not transfer patient (HTTP ${response.status}).`))
        return
      }
      setTransferTargets(prev => ({ ...prev, [patientId]: '' }))
      setTransferReasons(prev => ({ ...prev, [patientId]: '' }))
      setNotice('Patient transferred to new specialty.')
      await Promise.all([loadPatients(session.token), loadQueueAppointments(session.token)])
    } catch {
      setError('Could not reach the server. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  // ─── Clinical Slots & Appointment Status ─────────────────────────────────────

  async function createSlot(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!session) return
    clearFeedback()
    setIsSubmitting(true)
    try {
      const startsAt = new Date(`${slotDate}T${slotStartTime}:00`).toISOString()
      const endsAt = new Date(`${slotDate}T${slotEndTime}:00`).toISOString()
      const targetDoctorId = session.doctorId ?? slotDoctorId

      const response = await fetch(`${apiUrl}/appointments/slots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
        body: JSON.stringify({ doctorId: targetDoctorId, startsAt, endsAt }),
      })
      const payload = await readJsonSafe(response)
      if (!response.ok) {
        setError(extractError(payload, `Could not create slot (HTTP ${response.status}).`))
        return
      }
      setNotice('Availability slot published.')
      await loadSlots(session.token, session.doctorId ?? '')
    } catch {
      setError('Could not reach the server. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function updateAppointmentStatus(appointmentId: string, status: string) {
    if (!session) return
    clearFeedback()
    try {
      const response = await fetch(`${apiUrl}/appointments/${appointmentId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
        body: JSON.stringify({ status }),
      })
      const payload = await readJsonSafe(response)
      if (!response.ok) {
        setError(extractError(payload, 'Unable to update appointment status.'))
        return
      }
      setNotice(`Appointment marked as ${status}.`)
      await Promise.all([
        loadQueueAppointments(session.token),
        ...(hasAnyPerm(session.user, ['patient:read', 'patient:read_all'])
          ? [loadPatients(session.token)]
          : []),
      ])
    } catch {
      setError('Could not reach the server.')
    }
  }

  // ─── Render: Landing (Sign in / Register a hospital ONLY) ────────────────────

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
            <p className="hero-text">Sign in to your hospital account, or register a new hospital workspace.</p>
          </div>
          <div className="hero-note">
            <span className="note-label">The uMed promise</span>
            <p>One clear appointment. No paper slips. No guessing when you will be seen.</p>
          </div>
        </section>

        <section className="auth-panel" aria-labelledby="landing-heading">
          <div className="auth-tabs">
            <button
              className={`auth-tab ${landingTab === 'sign-in' ? 'active' : ''}`}
              type="button"
              onClick={() => { setLandingTab('sign-in'); clearFeedback() }}
            >
              Sign in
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

          {landingTab === 'sign-in' && (
            <div className="auth-panel-full">
              <p className="eyebrow">Account access</p>
              <h2 id="landing-heading">Sign in</h2>
              <p>Enter your email and password. If you belong to multiple hospitals, you will choose which one next.</p>
              <form onSubmit={handleSignIn}>
                <label>Email<input required type="email" placeholder="you@example.com" value={signInEmail} onChange={e => setSignInEmail(e.target.value)} autoFocus /></label>
                <label>Password<input required type="password" placeholder="Enter your password" value={signInPassword} onChange={e => setSignInPassword(e.target.value)} /></label>
                <button className="primary-button" type="submit" disabled={isSubmitting}>
                  {isSubmitting ? 'Signing in...' : 'Sign in'} <span aria-hidden="true">-&gt;</span>
                </button>
              </form>
            </div>
          )}

          {landingTab === 'register' && (
            <div className="auth-panel-full">
              <p className="eyebrow">Hospital onboarding</p>
              <h2 id="landing-heading">Register a hospital</h2>
              <p>Creates a private hospital workspace and your Super Admin account to bootstrap departments, specialties, and staff.</p>
              <form onSubmit={registerHospital}>
                <label>Hospital name<input required placeholder="City General Hospital" value={regName} onChange={e => setRegName(e.target.value)} /></label>
                <label>Contact email<input required type="email" placeholder="admin@hospital.org" value={regEmail} onChange={e => setRegEmail(e.target.value)} /></label>
                <label>Super Admin first name<input required placeholder="Sam" value={regAdminFirst} onChange={e => setRegAdminFirst(e.target.value)} /></label>
                <label>Super Admin last name<input required placeholder="Admin" value={regAdminLast} onChange={e => setRegAdminLast(e.target.value)} /></label>
                <label>Password<input required minLength={8} type="password" placeholder="At least 8 characters" value={regPassword} onChange={e => setRegPassword(e.target.value)} /></label>
                <button className="primary-button" type="submit" disabled={isSubmitting}>
                  {isSubmitting ? 'Registering...' : 'Register hospital'} <span aria-hidden="true">-&gt;</span>
                </button>
              </form>
            </div>
          )}
        </section>

        <footer><span>uMed / clinic access, made calmer.</span><span>Built for fewer queues.</span></footer>
      </main>
    )
  }

  // ─── Render: Choose hospital (only when user exists in multiple hospitals) ───

  if (view === 'select-hospital') {
    return (
      <main className="app-shell">
        <nav className="topbar">
          <button className="brand back-link" type="button" onClick={signOut} aria-label="Back to sign in">
            <span className="brand-mark">u</span><span>uMed</span>
          </button>
          <div className="topbar-status"><span className="status-dot" />Select hospital</div>
        </nav>

        <section className="auth-panel" aria-labelledby="choose-heading">
          {error && <div className="message error-message" role="alert">{error}</div>}
          <div className="auth-panel-full">
            <p className="eyebrow">Multiple hospital memberships</p>
            <h2 id="choose-heading">Choose which hospital to sign into</h2>
            <p>Your account is registered at more than one hospital. Select the workspace you want to open.</p>

            <ul className="hospital-list">
              {hospitalChoices.map(h => (
                <li key={h.id}>
                  <button
                    className="hospital-card"
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void chooseHospital(h.id)}
                  >
                    <strong>{h.name}</strong>
                    <span className="role-badge">{h.isSuperAdmin ? 'SUPER ADMIN' : h.role}</span>
                    <span className="hospital-cta">Continue →</span>
                  </button>
                </li>
              ))}
            </ul>

            <button className="auth-switch" type="button" onClick={signOut}>
              Sign in with a different account
            </button>
          </div>
        </section>

        <footer><span>uMed / clinic access, made calmer.</span><span>Built for fewer queues.</span></footer>
      </main>
    )
  }

  // ─── Render: Workspace ───────────────────────────────────────────────────────

  if (view === 'workspace' && session) {
    const { user } = session

    // ── PATIENT VIEW ───────────────────────────────────────────────────────────
    if (user.role === 'PATIENT') {
      return (
        <main className="app-shell">
          <nav className="topbar">
            <button className="brand" type="button" onClick={() => setView('workspace')} aria-label="uMed workspace">
              <span className="brand-mark">u</span><span>uMed</span>
            </button>
            <div className="topbar-status tenant-name">
              <span className="status-dot" />{session.hospital.name} · PATIENT
            </div>
            <div className="topbar-actions">
              <span className="user-pill">{user.firstName} {user.lastName}</span>
              <button className="quiet-button" type="button" onClick={signOut}>Sign out</button>
            </div>
          </nav>

          {error && <div className="message error-message" role="alert">{error}</div>}
          {notice && <div className="message success-message" role="status">{notice}</div>}

          <section className="dashboard-panel" aria-labelledby="dashboard-heading">
            <div className="dashboard-header">
              <div>
                <p className="eyebrow">Your appointments · {session.hospital.name}</p>
                <h2 id="dashboard-heading">Welcome, {user.firstName}.</h2>
              </div>
            </div>
            <div className="dashboard-grid">
              <div className="next-visit">
                {patientAppointments.length > 0 ? (
                  <>
                    <p className="dashboard-label">Next appointment</p>
                    <h3>{formatDate(patientAppointments[0].availabilitySlot.startsAt)}</h3>
                    <strong>{formatTime(patientAppointments[0].availabilitySlot.startsAt)}</strong>
                    <p>
                      Dr. {patientAppointments[0].doctor.user.firstName} {patientAppointments[0].doctor.user.lastName}
                      <br />
                      {formatDoctorSubtitle(
                        patientAppointments[0].doctor.specialty,
                        patientAppointments[0].doctor.user.department
                      )}
                    </p>
                    <span className="appointment-status">{patientAppointments[0].status}</span>
                  </>
                ) : (
                  <>
                    <p className="dashboard-label">Next appointment</p>
                    <h3>No appointment booked</h3>
                    <p>Choose an available time below to reserve your visit.</p>
                    <button
                      className="primary-button"
                      type="button"
                      onClick={() => document.getElementById('find-heading')?.scrollIntoView({ behavior: 'smooth' })}
                    >
                      Find a time <span aria-hidden="true">-&gt;</span>
                    </button>
                  </>
                )}
              </div>

              <div className="appointment-history">
                <div className="history-heading">
                  <p className="dashboard-label">All appointments</p>
                  <span>{patientAppointments.length} total</span>
                </div>
                {patientAppointments.length === 0 ? (
                  <p className="history-empty">Your appointments at {session.hospital.name} will appear here.</p>
                ) : (
                  patientAppointments.map(a => (
                    <div className="history-row" key={a.id}>
                      <div>
                        <strong>{formatDate(a.availabilitySlot.startsAt)} at {formatTime(a.availabilitySlot.startsAt)}</strong>
                        <span>
                          Dr. {a.doctor.user.firstName} {a.doctor.user.lastName} ·{' '}
                          {formatDoctorSubtitle(a.doctor.specialty, a.doctor.user.department)}
                          {a.reason ? ` — ${a.reason}` : ''}
                        </span>
                      </div>
                      <b>{a.status}</b>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>

          <section className="booking-panel" aria-labelledby="find-heading">
            <div className="panel-heading">
              <div><p className="eyebrow">Book a visit · {session.hospital.name}</p><h2 id="find-heading">Find an available time</h2></div>
              <span className="live-label"><span className="status-dot" />Live</span>
            </div>
            <form className="filters" onSubmit={e => { e.preventDefault(); void loadSlots(session.token) }}>
              <label>From<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
              <label>To<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
              <label className="doctor-filter">
                Doctor <span>(optional)</span>
                <select value={doctorIdFilter} onChange={e => setDoctorIdFilter(e.target.value)}>
                  <option value="">All doctors</option>
                  {doctors.map(d => (
                    <option key={d.id} value={d.id}>
                      Dr. {d.user.firstName} {d.user.lastName} ({formatDoctorSubtitle(d.specialty, d.user.department)})
                    </option>
                  ))}
                </select>
              </label>
              <button className="primary-button" type="submit">Search times <span aria-hidden="true">-&gt;</span></button>
            </form>
          </section>

          <section className="results-section">
            <div className="results-heading">
              <div><p className="eyebrow">Availability</p><h2>{slotsLoading ? 'Checking the schedule...' : `${slots.length} times available`}</h2></div>
              <span className="date-range">{formatDate(new Date(`${from}T12:00:00`).toISOString())} – {formatDate(new Date(`${to}T12:00:00`).toISOString())}</span>
            </div>
            {slotsLoading ? (
              <div className="empty-state"><div className="loader" /><p>Looking for open times...</p></div>
            ) : slots.length === 0 ? (
              <div className="empty-state"><div className="empty-icon">+</div><h3>No open times yet</h3><p>Once a doctor publishes availability it will appear here.</p></div>
            ) : (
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
                    <small>
                      Dr. {slot.doctor.user.firstName} {slot.doctor.user.lastName}<br />
                      {formatDoctorSubtitle(slot.doctor.specialty, slot.doctor.user.department)}
                      <i>+</i>
                    </small>
                  </button>
                ))}
              </div>
            )}
          </section>

          {selectedSlot && (
            <section id="confirm-panel" className="confirm-panel" aria-labelledby="confirm-heading">
              <div>
                <p className="eyebrow">Selected time</p>
                <h2 id="confirm-heading">{formatDate(selectedSlot.startsAt)}, {formatTime(selectedSlot.startsAt)}</h2>
                <p>
                  Dr. {selectedSlot.doctor.user.firstName} {selectedSlot.doctor.user.lastName},{' '}
                  {formatDoctorSubtitle(selectedSlot.doctor.specialty, selectedSlot.doctor.user.department)}
                </p>
              </div>
              <form onSubmit={bookAppointment}>
                <label>Reason <span>(optional)<input placeholder="e.g. routine check-up" value={reason} onChange={e => setReason(e.target.value)} /></span></label>
                <button className="primary-button" type="submit" disabled={isSubmitting}>
                  {isSubmitting ? 'Booking...' : 'Confirm appointment'} <span aria-hidden="true">-&gt;</span>
                </button>
              </form>
            </section>
          )}

          <footer><span>uMed / {session.hospital.name}</span><span>Built for fewer queues.</span></footer>
        </main>
      )
    }

    // ── HOSPITAL STAFF / SUPER ADMIN VIEW (Permission-driven, zero hardcoded departments)
    const canAdmin = hasAnyPerm(user, ['department:manage', 'specialty:manage', 'user:manage'])
    const canIntake = hasPerm(user, 'patient:create')
    const canQueue = hasAnyPerm(user, ['patient:read', 'patient:read_all', 'patient:transfer_specialty', 'appointment:manage'])
    const canSlots = hasPerm(user, 'slot:manage')
    const canReadAllPatients = hasPerm(user, 'patient:read_all')
    const canTransferSpecialty = hasPerm(user, 'patient:transfer_specialty')
    const canManageAppointments = hasPerm(user, 'appointment:manage')

    const editingTargetStaff = editingStaffId ? staffList.find(s => s.id === editingStaffId) : null

    return (
      <main className="app-shell">
        <nav className="topbar">
          <button className="brand" type="button" onClick={() => setView('workspace')} aria-label="uMed workspace">
            <span className="brand-mark">u</span><span>uMed</span>
          </button>
          <div className="topbar-status tenant-name">
            <span className="status-dot" />
            {session.hospital.name}
            {user.isSuperAdmin
              ? ' · SUPER ADMIN'
              : user.department
                ? ` · ${user.department.name}${user.specialty ? ` (${user.specialty.name})` : ''}`
                : ` · ${user.role}`}
          </div>
          <div className="topbar-actions">
            <span className="user-pill">{user.firstName} {user.lastName}</span>
            <button className="quiet-button" type="button" onClick={signOut}>Sign out</button>
          </div>
        </nav>

        <div className="workspace-tabs" role="tablist" aria-label="Hospital workspace sections">
          {canAdmin && (
            <button
              className={`auth-tab ${activeTab === 'admin' ? 'active' : ''}`}
              type="button"
              onClick={() => { setActiveTab('admin'); clearFeedback() }}
            >
              Administration
            </button>
          )}
          {canIntake && (
            <button
              className={`auth-tab ${activeTab === 'intake' ? 'active' : ''}`}
              type="button"
              onClick={() => { setActiveTab('intake'); clearFeedback() }}
            >
              Patient Intake & Check-In
            </button>
          )}
          {canQueue && (
            <button
              className={`auth-tab ${activeTab === 'queue' ? 'active' : ''}`}
              type="button"
              onClick={() => { setActiveTab('queue'); clearFeedback() }}
            >
              Patient Queue & Transfers
            </button>
          )}
          {canSlots && (
            <button
              className={`auth-tab ${activeTab === 'slots' ? 'active' : ''}`}
              type="button"
              onClick={() => { setActiveTab('slots'); clearFeedback() }}
            >
              Schedule & Slots
            </button>
          )}
        </div>

        {error && <div className="message error-message" role="alert">{error}</div>}
        {notice && <div className="message success-message" role="status">{notice}</div>}

        {/* ── TAB 1: ADMINISTRATION (Departments, Specialties, Staff) ──────── */}
        {activeTab === 'admin' && canAdmin && (
          <>
            <section className="dashboard-panel" aria-labelledby="admin-heading">
              <div className="dashboard-header">
                <div>
                  <p className="eyebrow">
                    {user.isSuperAdmin ? 'Super Admin Console' : 'Administration'} · {session.hospital.name}
                  </p>
                  <h2 id="admin-heading">Departments, specialties & staff provisioning</h2>
                </div>
              </div>
              <div className="admin-stats">
                <div className="next-visit">
                  <p className="dashboard-label">Departments</p>
                  <strong>{departments.length}</strong>
                  <p>Permission-bearing organizational units</p>
                </div>
                <div className="next-visit">
                  <p className="dashboard-label">Specialties</p>
                  <strong>{specialties.length}</strong>
                  <p>Clinical queues (optional on staff)</p>
                </div>
                <div className="next-visit">
                  <p className="dashboard-label">Staff accounts</p>
                  <strong>{staffList.filter(s => !s.isSuperAdmin).length}</strong>
                  <p>Assigned to hospital departments</p>
                </div>
              </div>
            </section>

            <section className="admin-grid">
              {hasPerm(user, 'department:manage') && (
                <div className="booking-panel">
                  <p className="eyebrow">Dynamic departments</p>
                  <h2>{editingDeptId ? 'Edit department' : 'Create department'}</h2>
                  <p className="panel-subtext">
                    Name any department (e.g. Records, Medicine, Nursing, Lab, Pharmacy) and attach permission keys directly to it.
                  </p>
                  <form className="stack-form" onSubmit={saveDepartment}>
                    <label>
                      Department name
                      <input
                        required
                        placeholder="e.g. Records"
                        value={deptName}
                        onChange={e => setDeptName(e.target.value)}
                      />
                    </label>
                    <label>
                      Description <span>(optional)</span>
                      <input
                        placeholder="e.g. Patient registration and front-desk intake"
                        value={deptDescription}
                        onChange={e => setDeptDescription(e.target.value)}
                      />
                    </label>
                    <div className="perm-group">
                      <span className="perm-heading">Department permissions</span>
                      <div className="perm-grid">
                        {permissionCatalog.map(perm => (
                          <label className="perm-checkbox" key={perm.id}>
                            <input
                              type="checkbox"
                              checked={deptPermKeys.includes(perm.key)}
                              onChange={() => toggleDeptPermission(perm.key)}
                            />
                            <div>
                              <strong>{perm.label}</strong>
                              <small>{perm.key} — {perm.description}</small>
                            </div>
                          </label>
                        ))}
                      </div>
                    </div>
                    <div className="form-actions">
                      <button className="primary-button" type="submit" disabled={isSubmitting}>
                        {editingDeptId ? 'Update department' : 'Create department'} <span aria-hidden="true">-&gt;</span>
                      </button>
                      {editingDeptId && (
                        <button className="quiet-button" type="button" onClick={resetDepartmentForm}>
                          Cancel edit
                        </button>
                      )}
                    </div>
                  </form>

                  <div className="directory-list">
                    {departments.length === 0 ? (
                      <p className="search-empty">No departments created yet.</p>
                    ) : (
                      departments.map(dept => (
                        <div className="directory-row column-row" key={dept.id}>
                          <div className="row-top">
                            <div>
                              <strong>{dept.name}</strong>
                              <span>{dept._count.users} staff{dept.description ? ` · ${dept.description}` : ''}</span>
                            </div>
                            <div className="row-actions">
                              <button className="link-button" type="button" onClick={() => startEditDepartment(dept)}>Edit</button>
                              <button className="link-button danger" type="button" onClick={() => void deleteDepartment(dept.id)}>Delete</button>
                            </div>
                          </div>
                          <div className="pill-row">
                            {dept.permissions.length === 0 ? (
                              <span className="perm-pill muted">No permissions</span>
                            ) : (
                              dept.permissions.map(p => (
                                <span className="perm-pill" key={p.id}>{p.key}</span>
                              ))
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {hasPerm(user, 'specialty:manage') && (
                <div className="booking-panel">
                  <p className="eyebrow">Dynamic clinical queues</p>
                  <h2>{editingSpecId ? 'Edit specialty' : 'Create specialty'}</h2>
                  <p className="panel-subtext">
                    Optional on staff accounts (e.g. General Medicine, Cardiology, Gynaecology); routes and filters patient queues.
                  </p>
                  <form className="stack-form" onSubmit={saveSpecialty}>
                    <label>
                      Specialty name
                      <input
                        required
                        placeholder="e.g. Cardiology"
                        value={specName}
                        onChange={e => setSpecName(e.target.value)}
                      />
                    </label>
                    <label>
                      Description <span>(optional)</span>
                      <input
                        placeholder="e.g. Heart & vascular care"
                        value={specDescription}
                        onChange={e => setSpecDescription(e.target.value)}
                      />
                    </label>
                    <div className="form-actions">
                      <button className="primary-button" type="submit" disabled={isSubmitting}>
                        {editingSpecId ? 'Update specialty' : 'Create specialty'} <span aria-hidden="true">-&gt;</span>
                      </button>
                      {editingSpecId && (
                        <button className="quiet-button" type="button" onClick={resetSpecialtyForm}>
                          Cancel edit
                        </button>
                      )}
                    </div>
                  </form>

                  <div className="directory-list">
                    {specialties.length === 0 ? (
                      <p className="search-empty">No specialties created yet.</p>
                    ) : (
                      specialties.map(spec => (
                        <div className="directory-row" key={spec.id}>
                          <div>
                            <strong>{spec.name}</strong>
                            <span>
                              {spec._count.users} staff · {spec._count.patients} patients
                              {spec.description ? ` · ${spec.description}` : ''}
                            </span>
                          </div>
                          <div className="row-actions">
                            <button className="link-button" type="button" onClick={() => startEditSpecialty(spec)}>Edit</button>
                            <button className="link-button danger" type="button" onClick={() => void deleteSpecialty(spec.id)}>Delete</button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </section>

            {hasPerm(user, 'user:manage') && (
              <section className="booking-panel" aria-labelledby="staff-mgmt-heading">
                <p className="eyebrow">Hospital staff provisioning</p>
                <h2 id="staff-mgmt-heading">{editingStaffId ? 'Edit staff user' : 'Create staff user'}</h2>
                <p className="panel-subtext">
                  Non-super-admin staff must belong to a Department (where their permissions come from). Specialty is optional.
                </p>

                {departments.length === 0 && !editingTargetStaff?.isSuperAdmin ? (
                  <p className="search-empty">Create at least one Department above before provisioning staff users.</p>
                ) : (
                  <form className="filters staff-form" onSubmit={saveStaffUser}>
                    <label>First name<input required placeholder="Maya" value={staffFirstName} onChange={e => setStaffFirstName(e.target.value)} /></label>
                    <label>Last name<input required placeholder="Okafor" value={staffLastName} onChange={e => setStaffLastName(e.target.value)} /></label>
                    {!editingStaffId && (
                      <>
                        <label>Email<input required type="email" placeholder="staff@hospital.org" value={staffEmail} onChange={e => setStaffEmail(e.target.value)} /></label>
                        <label>Temporary password<input required minLength={8} type="password" placeholder="At least 8 characters" value={staffPassword} onChange={e => setStaffPassword(e.target.value)} /></label>
                      </>
                    )}
                    <label>
                      Department {editingTargetStaff?.isSuperAdmin ? <span>(optional for Super Admin)</span> : ''}
                      <select
                        required={!editingTargetStaff?.isSuperAdmin}
                        value={staffDepartmentId}
                        onChange={e => setStaffDepartmentId(e.target.value)}
                      >
                        {editingTargetStaff?.isSuperAdmin && <option value="">None (Super Admin)</option>}
                        {departments.map(d => (
                          <option key={d.id} value={d.id}>{d.name}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Specialty <span>(optional)</span>
                      <select value={staffSpecialtyId} onChange={e => setStaffSpecialtyId(e.target.value)}>
                        <option value="">No specialty</option>
                        {specialties.map(s => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </select>
                    </label>
                    {!editingTargetStaff?.isSuperAdmin && (
                      <label>
                        Staff account type
                        <select value={staffRole} onChange={e => setStaffRole(e.target.value as 'DOCTOR' | 'STAFF')}>
                          <option value="STAFF">General Staff</option>
                          <option value="DOCTOR">Doctor (accepts appointments)</option>
                        </select>
                      </label>
                    )}
                    <div className="form-actions">
                      <button className="primary-button" type="submit" disabled={isSubmitting}>
                        {editingStaffId ? 'Save staff changes' : 'Create staff user'} <span aria-hidden="true">-&gt;</span>
                      </button>
                      {editingStaffId && (
                        <button className="quiet-button" type="button" onClick={resetStaffForm}>
                          Cancel edit
                        </button>
                      )}
                    </div>
                  </form>
                )}

                <div className="directory-list">
                  {staffList.map(member => (
                    <div className="directory-row" key={member.id}>
                      <div>
                        <strong>{member.firstName} {member.lastName}</strong>
                        <span>
                          {member.isSuperAdmin ? 'Super Admin (all permissions)' : (member.department?.name ?? 'No department')}
                          {member.specialty ? ` · ${member.specialty.name}` : ''}
                          {` · ${member.email}`}
                        </span>
                      </div>
                      <div className="row-actions">
                        <span className="role-badge">{member.isSuperAdmin ? 'SUPER ADMIN' : member.role}</span>
                        <button className="link-button" type="button" onClick={() => startEditStaff(member)}>Edit</button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {/* ── TAB 2: PATIENT INTAKE & CHECK-IN (patient:create) ────────────── */}
        {activeTab === 'intake' && canIntake && (
          <section className="admin-grid">
            <div className="booking-panel">
              <p className="eyebrow">Permission: patient:create</p>
              <h2>Register & check in patient</h2>
              <p className="panel-subtext">
                Register a new patient account under {session.hospital.name} and optionally assign their initial specialty queue.
              </p>
              <form className="stack-form" onSubmit={createPatient}>
                <label>First name<input required placeholder="Amina" value={patFirstName} onChange={e => setPatFirstName(e.target.value)} /></label>
                <label>Last name<input required placeholder="Mensah" value={patLastName} onChange={e => setPatLastName(e.target.value)} /></label>
                <label>Email<input required type="email" placeholder="patient@example.com" value={patEmail} onChange={e => setPatEmail(e.target.value)} /></label>
                <label>Temporary password<input required minLength={8} type="password" placeholder="At least 8 characters" value={patPassword} onChange={e => setPatPassword(e.target.value)} /></label>
                <label>
                  Initial specialty <span>(optional)</span>
                  <select value={patSpecialtyId} onChange={e => setPatSpecialtyId(e.target.value)}>
                    <option value="">Unassigned</option>
                    {specialties.map(s => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </label>
                <label className="inline-check">
                  <input type="checkbox" checked={patCheckInNow} onChange={e => setPatCheckInNow(e.target.checked)} />
                  <span>Check patient in immediately</span>
                </label>
                <label>
                  Check-in notes <span>(optional)</span>
                  <input placeholder="e.g. Walk-in fever / referral" value={patCheckInNotes} onChange={e => setPatCheckInNotes(e.target.value)} />
                </label>
                <button className="primary-button" type="submit" disabled={isSubmitting}>
                  {patCheckInNow ? 'Register & check in' : 'Register patient'} <span aria-hidden="true">-&gt;</span>
                </button>
              </form>
            </div>

            <div className="booking-panel">
              <p className="eyebrow">Returning patient</p>
              <h2>Check in existing patient</h2>
              <p className="panel-subtext">
                Select a registered patient and assign or confirm their initial specialty for today&apos;s visit.
              </p>
              {patients.length === 0 ? (
                <p className="search-empty">
                  {hasAnyPerm(user, ['patient:read', 'patient:read_all'])
                    ? 'No registered patients yet.'
                    : 'Grant patient:read or patient:read_all to list existing patients here, or check in booked appointments in the Queue tab.'}
                </p>
              ) : (
                <form className="stack-form" onSubmit={checkInExistingPatient}>
                  <label>
                    Patient
                    <select required value={checkInPatientId} onChange={e => setCheckInPatientId(e.target.value)}>
                      {patients.map(p => (
                        <option key={p.id} value={p.id}>
                          {p.user.firstName} {p.user.lastName} ({p.user.email})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Assign specialty <span>(optional)</span>
                    <select value={checkInSpecialtyId} onChange={e => setCheckInSpecialtyId(e.target.value)}>
                      <option value="">Keep current specialty</option>
                      {specialties.map(s => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Notes <span>(optional)</span>
                    <input placeholder="Arrival / triage notes" value={checkInNotes} onChange={e => setCheckInNotes(e.target.value)} />
                  </label>
                  <button className="primary-button" type="submit" disabled={isSubmitting}>
                    Check in patient <span aria-hidden="true">-&gt;</span>
                  </button>
                </form>
              )}
            </div>
          </section>
        )}

        {/* ── TAB 3: SPECIALTY QUEUE & TRANSFERS ───────────────────────────── */}
        {activeTab === 'queue' && canQueue && (
          <>
            {hasAnyPerm(user, ['patient:read', 'patient:read_all']) && (
              <section className="booking-panel" aria-labelledby="queue-heading">
                <div className="panel-heading">
                  <div>
                    <p className="eyebrow">
                      {canReadAllPatients
                        ? 'Hospital-wide patient access (patient:read_all)'
                        : user.specialty
                          ? `Scoped queue · ${user.specialty.name}`
                          : 'Patient queue (patient:read)'}
                    </p>
                    <h2 id="queue-heading">Patient queue & specialty transfers</h2>
                  </div>
                  {canReadAllPatients && specialties.length > 0 && (
                    <label className="compact-filter">
                      Filter by specialty
                      <select
                        value={queueSpecialtyFilter}
                        onChange={e => {
                          const next = e.target.value
                          setQueueSpecialtyFilter(next)
                          void loadPatients(session.token, next)
                        }}
                      >
                        <option value="">All specialties</option>
                        {specialties.map(s => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>

                {patients.length === 0 ? (
                  <p className="search-empty">
                    {user.specialty && !canReadAllPatients
                      ? `No patients are currently assigned to ${user.specialty.name}.`
                      : 'No patients found.'}
                  </p>
                ) : (
                  <div className="directory-list">
                    {patients.map(p => (
                      <div className="directory-row column-row" key={p.id}>
                        <div className="row-top">
                          <div>
                            <strong>{p.user.firstName} {p.user.lastName}</strong>
                            <span>
                              {p.user.email}
                              {p.checkInNotes ? ` · Notes: ${p.checkInNotes}` : ''}
                            </span>
                          </div>
                          <div className="pill-row">
                            <span className={`status-pill ${p.isCheckedIn ? 'checked' : ''}`}>
                              {p.isCheckedIn ? 'CHECKED IN' : 'REGISTERED'}
                            </span>
                            <span className="role-badge">
                              {p.specialty ? p.specialty.name : 'Unassigned'}
                            </span>
                          </div>
                        </div>

                        {canTransferSpecialty && specialties.length > 0 && (
                          <div className="transfer-bar">
                            <select
                              value={transferTargets[p.id] ?? ''}
                              onChange={e => setTransferTargets(prev => ({ ...prev, [p.id]: e.target.value }))}
                            >
                              <option value="">Transfer to specialty...</option>
                              {specialties
                                .filter(s => s.id !== p.specialtyId)
                                .map(s => (
                                  <option key={s.id} value={s.id}>{s.name}</option>
                                ))}
                            </select>
                            <input
                              placeholder="Transfer reason (optional)"
                              value={transferReasons[p.id] ?? ''}
                              onChange={e => setTransferReasons(prev => ({ ...prev, [p.id]: e.target.value }))}
                            />
                            <button
                              className="primary-button"
                              type="button"
                              disabled={isSubmitting || !transferTargets[p.id]}
                              onClick={() => void transferPatientSpecialty(p.id, transferTargets[p.id] ?? '')}
                            >
                              Transfer
                            </button>
                          </div>
                        )}

                        {p.specialtyTransfers.length > 0 && (
                          <div className="transfer-history">
                            <span className="history-label">Transfer history:</span>
                            {p.specialtyTransfers.map(t => (
                              <small key={t.id}>
                                {formatDate(t.createdAt)} {formatTime(t.createdAt)}:{' '}
                                {t.fromSpecialty ? t.fromSpecialty.name : 'Intake'} → <strong>{t.toSpecialty.name}</strong>{' '}
                                by {t.transferredBy.firstName} {t.transferredBy.lastName}
                                {t.reason ? ` (${t.reason})` : ''}
                              </small>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            <section className="dashboard-panel" aria-labelledby="appt-queue-heading">
              <div className="dashboard-header">
                <div>
                  <p className="eyebrow">Scheduled visits</p>
                  <h2 id="appt-queue-heading">Appointments queue</h2>
                </div>
              </div>
              <div className="staff-list">
                {queueAppointments.length === 0 ? (
                  <p className="history-empty">No scheduled appointments in this view.</p>
                ) : (
                  queueAppointments.map(a => (
                    <div className="history-row staff-row" key={a.id}>
                      <div>
                        <strong>
                          {formatDate(a.availabilitySlot.startsAt)} at {formatTime(a.availabilitySlot.startsAt)} — {a.patient.user.firstName} {a.patient.user.lastName}
                        </strong>
                        <span>
                          Dr. {a.doctor.user.firstName} {a.doctor.user.lastName}
                          {a.doctor.specialty ? ` (${a.doctor.specialty.name})` : ''}
                          {a.reason ? ` · ${a.reason}` : ''}
                        </span>
                      </div>
                      <div className="status-actions">
                        <b>{a.status}</b>
                        {(canIntake || canManageAppointments) && (
                          <button className="mini-button" type="button" onClick={() => void updateAppointmentStatus(a.id, 'CHECKED_IN')}>Check in</button>
                        )}
                        {canManageAppointments && (
                          <>
                            <button className="mini-button" type="button" onClick={() => void updateAppointmentStatus(a.id, 'COMPLETED')}>Complete</button>
                            <button className="mini-button" type="button" onClick={() => void updateAppointmentStatus(a.id, 'NO_SHOW')}>No show</button>
                            <button className="mini-button" type="button" onClick={() => void updateAppointmentStatus(a.id, 'CANCELLED')}>Cancel</button>
                          </>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </>
        )}

        {/* ── TAB 4: SCHEDULE & SLOTS (slot:manage) ────────────────────────── */}
        {activeTab === 'slots' && canSlots && (
          <>
            <section className="booking-panel" aria-labelledby="slot-heading">
              <div className="panel-heading">
                <div><p className="eyebrow">Availability (slot:manage)</p><h2 id="slot-heading">Publish an open slot</h2></div>
              </div>
              {!session.doctorId && doctors.length === 0 ? (
                <p className="search-empty">No doctors are provisioned yet.</p>
              ) : (
                <form className="filters" onSubmit={createSlot}>
                  {!session.doctorId && (
                    <label>
                      Doctor
                      <select required value={slotDoctorId} onChange={e => setSlotDoctorId(e.target.value)}>
                        {doctors.map(d => (
                          <option key={d.id} value={d.id}>
                            Dr. {d.user.firstName} {d.user.lastName} ({formatDoctorSubtitle(d.specialty, d.user.department)})
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>Date<input required type="date" value={slotDate} onChange={e => setSlotDate(e.target.value)} /></label>
                  <label>Starts at<input required type="time" value={slotStartTime} onChange={e => setSlotStartTime(e.target.value)} /></label>
                  <label>Ends at<input required type="time" value={slotEndTime} onChange={e => setSlotEndTime(e.target.value)} /></label>
                  <button className="primary-button" type="submit" disabled={isSubmitting}>
                    {isSubmitting ? 'Saving...' : 'Publish slot'} <span aria-hidden="true">-&gt;</span>
                  </button>
                </form>
              )}
            </section>

            <section className="results-section">
              <div className="results-heading">
                <div><p className="eyebrow">Open schedule</p><h2>{slots.length} unbooked slots</h2></div>
              </div>
              {slots.length === 0 ? (
                <div className="empty-state"><h3>No open slots</h3><p>Publish a slot above so patients can book appointments.</p></div>
              ) : (
                <div className="slot-grid">
                  {slots.map(slot => (
                    <div className="slot-card" key={slot.id}>
                      <span>{formatDate(slot.startsAt)}</span>
                      <strong>{formatTime(slot.startsAt)}</strong>
                      <small>
                        Dr. {slot.doctor.user.firstName} {slot.doctor.user.lastName} · Until {formatTime(slot.endsAt)}
                      </small>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        <footer><span>uMed / {session.hospital.name}</span><span>Built for fewer queues.</span></footer>
      </main>
    )
  }

  return null
}

export default App
