import { useEffect, useState } from 'react'
import { CalendarClock, CheckCheck, XCircle } from 'lucide-react'
import type { Appointment, AppointmentStatus, AvailableSlots } from '../types'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { useAsync } from '../hooks/useAsync'
import { clinicService } from '../services/clinicService'
import { errorMessage } from '../services/api'
import { isStaff } from '../utils/roles'
import { formatDate, formatMoney, nowLocalIso, todayIso } from '../utils/format'
import { Card, EmptyState, ErrorBanner, PageHeader, Spinner } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Input, Select } from '../components/ui/Field'
import { ConfirmDialog, Modal } from '../components/ui/Modal'
import { Pagination } from '../components/ui/Pagination'
import { StatusBadge } from '../components/ui/StatusBadge'
import { cn } from '../utils/cn'

const isActive = (a: Appointment) => (a.status === 'BOOKED' || a.status === 'RESCHEDULED') && `${a.date}T${a.startTime}` > nowLocalIso()

export default function AppointmentsPage() {
  const { user } = useAuth()
  const staff = isStaff(user)
  const toast = useToast()
  const [filters, setFilters] = useState({ status: '' as AppointmentStatus | '', from: '', to: '', doctorId: '' })
  const [page, setPage] = useState(0)
  const doctors = useAsync(() => (staff ? clinicService.doctors({ activeOnly: false }) : Promise.resolve([])), [staff])
  const list = useAsync(
    () => clinicService.appointments({ status: filters.status, from: filters.from || undefined, to: filters.to || undefined, doctorId: filters.doctorId ? Number(filters.doctorId) : undefined, page, size: 15 }),
    [filters, page],
  )
  const [toCancel, setToCancel] = useState<Appointment | null>(null)
  const [busy, setBusy] = useState(false)
  const [resched, setResched] = useState<Appointment | null>(null)

  const update = (patch: Partial<typeof filters>) => {
    setFilters((f) => ({ ...f, ...patch }))
    setPage(0)
  }

  const cancel = async () => {
    if (!toCancel) return
    setBusy(true)
    try {
      await clinicService.cancel(toCancel.appointmentCode)
      toast.success(`Appointment ${toCancel.appointmentCode} cancelled`)
      list.reload()
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setBusy(false)
      setToCancel(null)
    }
  }

  const complete = async (a: Appointment) => {
    try {
      await clinicService.setStatus(a.appointmentCode, 'COMPLETED')
      toast.success('Marked as completed')
      list.reload()
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  return (
    <div>
      <PageHeader title={staff ? 'Appointment Management' : 'My Appointments'} subtitle={staff ? 'All appointments across doctors.' : 'Appointments you booked, including those made through the assistant.'} />
      <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Select label="Status" value={filters.status} onChange={(e) => update({ status: e.target.value as AppointmentStatus | '' })}>
          <option value="">All</option>
          {['BOOKED', 'RESCHEDULED', 'CANCELLED', 'COMPLETED'].map((s) => <option key={s} value={s}>{s.charAt(0) + s.slice(1).toLowerCase()}</option>)}
        </Select>
        <Input label="From" type="date" value={filters.from} onChange={(e) => update({ from: e.target.value })} />
        <Input label="To" type="date" value={filters.to} onChange={(e) => update({ to: e.target.value })} />
        {staff && (
          <Select label="Doctor" value={filters.doctorId} onChange={(e) => update({ doctorId: e.target.value })}>
            <option value="">All doctors</option>
            {doctors.data?.map((d) => <option key={d.id} value={d.id}>{d.fullName}</option>)}
          </Select>
        )}
      </Card>

      <Card>
        {list.error && <div className="p-4"><ErrorBanner message={list.error} onRetry={list.reload} /></div>}
        {list.loading ? (
          <Spinner />
        ) : !list.data?.content.length ? (
          <EmptyState title="No appointments" description="Ask the Clinic Assistant to book one for you." icon={<CalendarClock className="h-6 w-6" />} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b border-line text-left text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">ID</th>
                  <th className="px-4 py-3 font-medium">When</th>
                  <th className="px-4 py-3 font-medium">Doctor</th>
                  <th className="px-4 py-3 font-medium">Patient</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.data.content.map((a) => (
                  <tr key={a.id} className="hover:bg-surface-2/50">
                    <td className="px-4 py-3 font-mono text-xs">{a.appointmentCode}</td>
                    <td className="px-4 py-3">
                      {formatDate(a.date)}
                      <div className="text-xs text-muted">{a.startTime}–{a.endTime}</div>
                    </td>
                    <td className="px-4 py-3">
                      {a.doctorName}
                      <div className="text-xs text-muted">{a.specialization} · {formatMoney(a.consultationFee)}</div>
                    </td>
                    <td className="px-4 py-3">
                      {a.patientName}
                      <div className="text-xs text-muted">{a.patientPhone}</div>
                    </td>
                    <td className="px-4 py-3"><StatusBadge status={a.status} /></td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        {isActive(a) && <Button size="sm" variant="outline" onClick={() => setResched(a)}>Reschedule</Button>}
                        {isActive(a) && <Button size="sm" variant="ghost" icon={<XCircle className="h-3.5 w-3.5" />} onClick={() => setToCancel(a)}>Cancel</Button>}
                        {staff && (a.status === 'BOOKED' || a.status === 'RESCHEDULED') && (
                          <Button size="sm" variant="ghost" icon={<CheckCheck className="h-3.5 w-3.5" />} onClick={() => complete(a)}>Complete</Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && <Pagination page={list.data.page} totalPages={list.data.totalPages} totalElements={list.data.totalElements} onChange={setPage} />}
      </Card>

      <ConfirmDialog open={!!toCancel} title="Cancel appointment?" message={`Cancel ${toCancel?.appointmentCode} with ${toCancel?.doctorName} on ${formatDate(toCancel?.date)} at ${toCancel?.startTime}?`} confirmLabel="Cancel appointment" danger loading={busy} onConfirm={cancel} onClose={() => setToCancel(null)} />
      {resched && <RescheduleModal appointment={resched} onClose={() => setResched(null)} onDone={() => { setResched(null); list.reload() }} />}
    </div>
  )
}

function RescheduleModal({ appointment: a, onClose, onDone }: { appointment: Appointment; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [date, setDate] = useState(a.date >= todayIso() ? a.date : todayIso())
  const [slots, setSlots] = useState<AvailableSlots | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setSlots(null)
    setPicked(null)
    setError(null)
    clinicService.slots(a.doctorId, date).then(setSlots).catch((e) => setError(errorMessage(e)))
  }, [a.doctorId, date])

  const save = async () => {
    if (!picked) return
    setSaving(true)
    try {
      const res = await clinicService.reschedule(a.appointmentCode, date, picked)
      toast.success(`Moved to ${formatDate(res.date)} at ${res.startTime}`)
      onDone()
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={`Reschedule ${a.appointmentCode}`} footer={<><Button variant="outline" onClick={onClose}>Close</Button><Button loading={saving} disabled={!picked} onClick={save}>Confirm new time</Button></>}>
      <p className="mb-4 text-sm text-muted">Currently {formatDate(a.date)} at {a.startTime} with {a.doctorName}.</p>
      <Input label="New date" type="date" min={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} />
      <div className="mt-4">
        {error && <ErrorBanner message={error} />}
        {!slots && !error && <Spinner label="Checking availability…" />}
        {slots && !slots.worksThatDay && <p className="text-sm text-amber-600">{slots.doctorName} does not work on {slots.dayOfWeek.toLowerCase()}s.</p>}
        {slots && slots.worksThatDay && slots.slots.length === 0 && <p className="text-sm text-amber-600">No free slots on this date.</p>}
        <div className="flex flex-wrap gap-1.5">
          {slots?.slots.map((s) => (
            <button key={s.start} onClick={() => setPicked(s.start)} className={cn('rounded-lg border px-2.5 py-1 text-xs font-medium', picked === s.start ? 'border-teal-600 bg-teal-600 text-white' : 'border-line hover:border-teal-400')}>
              {s.start}
            </button>
          ))}
        </div>
      </div>
    </Modal>
  )
}
