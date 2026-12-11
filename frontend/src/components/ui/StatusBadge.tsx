import { Badge, type Tone } from './Card'
import { titleCase } from '../../utils/format'

const tones: Record<string, Tone> = {
  BOOKED: 'blue',
  RESCHEDULED: 'violet',
  CANCELLED: 'red',
  COMPLETED: 'green',
  PENDING: 'amber',
  CONFIRMED: 'blue',
  OUT_FOR_DELIVERY: 'violet',
  DELIVERED: 'green',
}

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={tones[status] ?? 'gray'}>{titleCase(status)}</Badge>
}
