import type { UiBlock } from '../../../types'
import { AppointmentCard, AppointmentList, DoctorCards, SlotPicker } from './ClinicBlocks'
import { OrderCard, OrderList, ProductCards, QuoteCard } from './FloristBlocks'

/** Renders structured tool results attached to an assistant message. Unknown block types are ignored. */
export function UiBlockRenderer({ block, onAction, disabled }: { block: UiBlock; onAction: (text: string) => void; disabled?: boolean }) {
  const d = block.data ?? {}
  switch (block.type) {
    case 'doctor_list':
      return <DoctorCards doctors={d.doctors ?? []} onAction={onAction} disabled={disabled} />
    case 'slot_picker':
      return <SlotPicker data={d} onAction={onAction} disabled={disabled} />
    case 'appointment_confirmation':
      return <AppointmentCard action={d.action} appointment={d.appointment} />
    case 'appointment_list':
      return <AppointmentList appointments={d.appointments ?? []} onAction={onAction} disabled={disabled} />
    case 'product_list':
      return <ProductCards products={d.products ?? []} currency={d.currency} note={d.note} onAction={onAction} disabled={disabled} />
    case 'order_summary':
      return <QuoteCard quote={d.quote} />
    case 'order_confirmation':
      return <OrderCard action={d.action} order={d.order} />
    case 'order_list':
      return <OrderList orders={d.orders ?? []} onAction={onAction} disabled={disabled} />
    default:
      return null
  }
}
