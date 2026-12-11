import { CalendarCheck, CalendarClock, CalendarX, Clock, Stethoscope, User } from 'lucide-react'
import type { Appointment, Doctor, Slot } from '../../../types'
import { formatDate, formatMoney, DAY_NAMES } from '../../../utils/format'
import { StatusBadge } from '../../ui/StatusBadge'
import { cn } from '../../../utils/cn'

type Act = (text: string) => void

export function DoctorCards({ doctors, onAction, disabled }: { doctors: Doctor[]; onAction: Act; disabled?: boolean }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {doctors.map((d) => (
        <div key={d.id} className="rounded-xl border border-line bg-surface p-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300">
              <Stethoscope className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{d.fullName}</p>
              <p className="text-xs text-muted">
                {d.specialization} · {d.experienceYears} yrs experience
              </p>
            </div>
            <span className="text-sm font-semibold text-teal-700 dark:text-teal-300">{formatMoney(d.consultationFee)}</span>
          </div>
          {d.availability?.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1">
              {d.availability.map((a, i) => (
                <span key={i} className="rounded-md bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted">
                  {DAY_NAMES[a.dayOfWeek - 1]} {a.startTime}–{a.endTime}
                </span>
              ))}
            </div>
          )}
          <button
            disabled={disabled}
            onClick={() => onAction(`When is ${d.fullName} (doctor #${d.id}) next available?`)}
            className="mt-3 w-full rounded-lg border border-teal-300 py-1.5 text-xs font-medium text-teal-700 hover:bg-teal-50 disabled:opacity-50 dark:border-teal-800 dark:text-teal-300 dark:hover:bg-teal-950/40"
          >
            Check availability
          </button>
        </div>
      ))}
    </div>
  )
}

interface SlotDay {
  date: string
  dayOfWeek: string
  slots: Slot[]
}

export function SlotPicker({ data, onAction, disabled }: { data: { doctorId: number; doctorName: string; consultationFee: number; days: SlotDay[] }; onAction: Act; disabled?: boolean }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="mb-3 flex items-center gap-2 text-sm">
        <Clock className="h-4 w-4 text-teal-600" />
        <span className="font-semibold">Available slots · {data.doctorName}</span>
        <span className="ml-auto text-xs text-muted">Fee {formatMoney(data.consultationFee)}</span>
      </div>
      <div className="space-y-3">
        {data.days.map((day) => (
          <div key={day.date}>
            <p className="mb-1.5 text-xs font-medium text-muted">{formatDate(day.date)}</p>
            <div className="flex flex-wrap gap-1.5">
              {day.slots.map((s) => (
                <button
                  key={s.start}
                  disabled={disabled}
                  onClick={() => onAction(`I'd like the ${s.start} slot on ${day.date} with ${data.doctorName} (doctor #${data.doctorId}).`)}
                  className="rounded-lg border border-teal-300 px-2.5 py-1 text-xs font-medium text-teal-800 transition hover:bg-teal-600 hover:text-white disabled:opacity-50 dark:border-teal-800 dark:text-teal-200"
                >
                  {s.start}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[11px] text-muted">Pick a time — the assistant will confirm details before booking.</p>
    </div>
  )
}

const ACTIONS = {
  booked: { title: 'Appointment booked', icon: CalendarCheck, tone: 'border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/30', iconTone: 'text-emerald-600' },
  rescheduled: { title: 'Appointment rescheduled', icon: CalendarClock, tone: 'border-violet-300 bg-violet-50 dark:border-violet-800 dark:bg-violet-950/30', iconTone: 'text-violet-600' },
  cancelled: { title: 'Appointment cancelled', icon: CalendarX, tone: 'border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/30', iconTone: 'text-red-600' },
  details: { title: 'Appointment details', icon: CalendarClock, tone: 'border-line bg-surface', iconTone: 'text-teal-600' },
} as const

export function AppointmentCard({ action, appointment: a }: { action: keyof typeof ACTIONS; appointment: Appointment }) {
  const meta = ACTIONS[action] ?? ACTIONS.details
  const Icon = meta.icon
  return (
    <div className={cn('rounded-xl border p-4', meta.tone)}>
      <div className="flex items-center gap-2">
        <Icon className={cn('h-5 w-5', meta.iconTone)} />
        <p className="font-semibold">{meta.title}</p>
        <span className="ml-auto">
          <StatusBadge status={a.status} />
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <div className="col-span-2">
          <dt className="text-xs text-muted">Appointment ID</dt>
          <dd className="font-mono font-semibold tracking-wide">{a.appointmentCode}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Doctor</dt>
          <dd>{a.doctorName}</dd>
          <dd className="text-xs text-muted">{a.specialization}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">When</dt>
          <dd>{formatDate(a.date)}</dd>
          <dd className="text-xs text-muted">
            {a.startTime}–{a.endTime}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Patient</dt>
          <dd className="flex items-center gap-1">
            <User className="h-3 w-3" /> {a.patientName}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Consultation fee</dt>
          <dd>{formatMoney(a.consultationFee)}</dd>
        </div>
      </dl>
    </div>
  )
}

export function AppointmentList({ appointments, onAction, disabled }: { appointments: Appointment[]; onAction: Act; disabled?: boolean }) {
  return (
    <div className="divide-y divide-line rounded-xl border border-line bg-surface">
      {appointments.map((a) => (
        <button
          key={a.appointmentCode}
          disabled={disabled}
          onClick={() => onAction(`Show me the details of appointment ${a.appointmentCode}.`)}
          className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-surface-2 disabled:opacity-60"
        >
          <CalendarClock className="h-4 w-4 text-teal-600" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              {formatDate(a.date)} · {a.startTime}
            </p>
            <p className="truncate text-xs text-muted">
              {a.doctorName} · {a.appointmentCode}
            </p>
          </div>
          <StatusBadge status={a.status} />
        </button>
      ))}
    </div>
  )
}
