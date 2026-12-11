import { useState } from 'react'
import { Pencil, Plus, Search, Stethoscope, Trash2, X } from 'lucide-react'
import type { Availability, Doctor } from '../types'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { useAsync } from '../hooks/useAsync'
import { useDebounce } from '../hooks/useDebounce'
import { clinicService, type DoctorInput } from '../services/clinicService'
import { errorMessage, toApiError } from '../services/api'
import { isStaff } from '../utils/roles'
import { DAY_NAMES, formatMoney } from '../utils/format'
import { Badge, Card, EmptyState, ErrorBanner, PageHeader, Spinner } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Input, Select, Textarea, Toggle } from '../components/ui/Field'
import { ConfirmDialog, Modal } from '../components/ui/Modal'

type Row = Omit<Availability, 'id' | 'dayName'>
const emptyDoctor = (): DoctorInput & { availability: Row[] } => ({
  fullName: '', specialization: '', experienceYears: 0, consultationFee: 0, bio: '', email: '', phone: '', active: true,
  availability: [{ dayOfWeek: 1, startTime: '09:00', endTime: '17:00', slotMinutes: 30 }],
})

export default function DoctorsPage() {
  const { user } = useAuth()
  const staff = isStaff(user)
  const toast = useToast()
  const [q, setQ] = useState('')
  const [specialization, setSpecialization] = useState('')
  const [showInactive, setShowInactive] = useState(false)
  const dq = useDebounce(q)
  const doctors = useAsync(() => clinicService.doctors({ q: dq || undefined, specialization: specialization || undefined, activeOnly: !showInactive }), [dq, specialization, showInactive])
  const specs = useAsync(() => clinicService.specializations(), [])

  const [editing, setEditing] = useState<Doctor | 'new' | null>(null)
  const [form, setForm] = useState(emptyDoctor())
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [toDelete, setToDelete] = useState<Doctor | null>(null)

  const open = (d: Doctor | 'new') => {
    setErrors({})
    setEditing(d)
    setForm(
      d === 'new'
        ? emptyDoctor()
        : {
            fullName: d.fullName, specialization: d.specialization, experienceYears: d.experienceYears, consultationFee: Number(d.consultationFee),
            bio: d.bio ?? '', email: d.email ?? '', phone: d.phone ?? '', active: d.active,
            availability: d.availability.map(({ dayOfWeek, startTime, endTime, slotMinutes }) => ({ dayOfWeek, startTime, endTime, slotMinutes })),
          },
    )
  }

  const save = async () => {
    setSaving(true)
    setErrors({})
    const payload: DoctorInput = { ...form, email: form.email || undefined, phone: form.phone || undefined, bio: form.bio || undefined }
    try {
      if (editing === 'new') await clinicService.createDoctor(payload)
      else if (editing) await clinicService.updateDoctor(editing.id, payload)
      toast.success(editing === 'new' ? 'Doctor added' : 'Doctor updated')
      setEditing(null)
      doctors.reload()
      specs.reload()
    } catch (e) {
      const err = toApiError(e)
      if (err.fieldErrors) setErrors(err.fieldErrors)
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!toDelete) return
    try {
      const res = await clinicService.deleteDoctor(toDelete.id)
      toast.success(res.message)
      doctors.reload()
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setToDelete(null)
    }
  }

  const setRow = (i: number, patch: Partial<Row>) => setForm((f) => ({ ...f, availability: f.availability.map((r, j) => (j === i ? { ...r, ...patch } : r)) }))

  return (
    <div>
      <PageHeader
        title={staff ? 'Doctor Management' : 'Our Doctors'}
        subtitle={staff ? 'Add doctors, set fees and manage weekly working hours.' : 'Browse our specialists. Ask Clara to book with any of them.'}
        actions={staff && <Button icon={<Plus className="h-4 w-4" />} onClick={() => open('new')}>Add doctor</Button>}
      />
      <Card className="mb-4 flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-[34px] h-4 w-4 text-muted" />
          <Input label="Search" placeholder="Doctor name…" className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="sm:w-56">
          <Select label="Specialization" value={specialization} onChange={(e) => setSpecialization(e.target.value)}>
            <option value="">All</option>
            {specs.data?.map((s) => <option key={s}>{s}</option>)}
          </Select>
        </div>
        {staff && <div className="sm:w-48"><Toggle label="Show inactive" checked={showInactive} onChange={setShowInactive} /></div>}
      </Card>

      {doctors.error && <ErrorBanner message={doctors.error} onRetry={doctors.reload} />}
      {doctors.loading ? (
        <Spinner />
      ) : !doctors.data?.length ? (
        <Card><EmptyState title="No doctors found" icon={<Stethoscope className="h-6 w-6" />} /></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {doctors.data.map((d) => (
            <Card key={d.id} className="flex flex-col p-5">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300">
                  <Stethoscope className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{d.fullName}</p>
                  <p className="text-sm text-muted">{d.specialization} · {d.experienceYears} yrs</p>
                </div>
                {!d.active && <Badge tone="gray">Inactive</Badge>}
              </div>
              {d.bio && <p className="mt-3 line-clamp-2 text-sm text-muted">{d.bio}</p>}
              <div className="mt-3 flex flex-wrap gap-1">
                {d.availability.map((a, i) => (
                  <span key={i} className="rounded-md bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted">
                    {DAY_NAMES[a.dayOfWeek - 1]} {a.startTime}–{a.endTime} · {a.slotMinutes}m
                  </span>
                ))}
                {d.availability.length === 0 && <span className="text-xs text-amber-600">No working hours set</span>}
              </div>
              <div className="mt-auto flex items-center justify-between pt-4">
                <span className="font-semibold text-teal-700 dark:text-teal-300">{formatMoney(d.consultationFee)}</span>
                {staff && (
                  <div className="flex gap-1">
                    <Button size="sm" variant="outline" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => open(d)}>Edit</Button>
                    <Button size="sm" variant="ghost" aria-label={`Delete ${d.fullName}`} icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setToDelete(d)} />
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={!!editing}
        wide
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Add doctor' : 'Edit doctor'}
        footer={<><Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button><Button loading={saving} onClick={save}>Save</Button></>}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Full name" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} error={errors.fullName} />
          <Input label="Specialization" list="specs" value={form.specialization} onChange={(e) => setForm({ ...form, specialization: e.target.value })} error={errors.specialization} />
          <datalist id="specs">{specs.data?.map((s) => <option key={s} value={s} />)}</datalist>
          <Input label="Experience (years)" type="number" min={0} value={form.experienceYears} onChange={(e) => setForm({ ...form, experienceYears: Number(e.target.value) })} error={errors.experienceYears} />
          <Input label="Consultation fee" type="number" min={0} step="0.01" value={form.consultationFee} onChange={(e) => setForm({ ...form, consultationFee: Number(e.target.value) })} error={errors.consultationFee} />
          <Input label="Email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} error={errors.email} />
          <Input label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} error={errors.phone} />
          <div className="sm:col-span-2">
            <Textarea label="Bio" value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} />
          </div>
          <div className="sm:col-span-2"><Toggle label="Accepting appointments" checked={!!form.active} onChange={(v) => setForm({ ...form, active: v })} /></div>
        </div>
        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-semibold">Weekly working hours</p>
            <Button size="sm" variant="outline" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setForm((f) => ({ ...f, availability: [...f.availability, { dayOfWeek: 1, startTime: '09:00', endTime: '13:00', slotMinutes: 30 }] }))}>Add window</Button>
          </div>
          <div className="space-y-2">
            {form.availability.map((r, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_1fr_1fr_auto] items-end gap-2">
                <Select aria-label="Day" value={r.dayOfWeek} onChange={(e) => setRow(i, { dayOfWeek: Number(e.target.value) })}>
                  {DAY_NAMES.map((n, d) => <option key={n} value={d + 1}>{n}</option>)}
                </Select>
                <Input aria-label="Start" type="time" value={r.startTime} onChange={(e) => setRow(i, { startTime: e.target.value })} />
                <Input aria-label="End" type="time" value={r.endTime} onChange={(e) => setRow(i, { endTime: e.target.value })} />
                <Select aria-label="Slot length" value={r.slotMinutes} onChange={(e) => setRow(i, { slotMinutes: Number(e.target.value) })}>
                  {[10, 15, 20, 30, 40, 45, 60].map((m) => <option key={m} value={m}>{m} min</option>)}
                </Select>
                <button className="mb-2 rounded p-1 text-muted hover:text-red-600" aria-label="Remove window" onClick={() => setForm((f) => ({ ...f, availability: f.availability.filter((_, j) => j !== i) }))}>
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!toDelete}
        title="Remove doctor?"
        message={`${toDelete?.fullName} will be deleted. If they have past appointments they are deactivated instead; doctors with upcoming appointments cannot be removed.`}
        confirmLabel="Remove"
        danger
        onConfirm={remove}
        onClose={() => setToDelete(null)}
      />
    </div>
  )
}
