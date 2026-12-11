import { useState } from 'react'
import { ClipboardList, Eye } from 'lucide-react'
import type { Order, OrderStatus } from '../types'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { useAsync } from '../hooks/useAsync'
import { floristService } from '../services/floristService'
import { errorMessage } from '../services/api'
import { isStaff } from '../utils/roles'
import { formatDate, formatDateTime, formatMoney, titleCase } from '../utils/format'
import { Card, EmptyState, ErrorBanner, PageHeader, Spinner } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Input, Select } from '../components/ui/Field'
import { ConfirmDialog, Modal } from '../components/ui/Modal'
import { Pagination } from '../components/ui/Pagination'
import { StatusBadge } from '../components/ui/StatusBadge'
import { OrderCard } from '../components/chat/blocks/FloristBlocks'

const NEXT: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['OUT_FOR_DELIVERY', 'CANCELLED'],
  OUT_FOR_DELIVERY: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
}

export default function OrdersPage() {
  const { user } = useAuth()
  const staff = isStaff(user)
  const [status, setStatus] = useState<OrderStatus | ''>('')
  const [deliveryDate, setDeliveryDate] = useState('')
  const [page, setPage] = useState(0)
  const list = useAsync(() => floristService.orders({ status, deliveryDate: deliveryDate || undefined, page, size: 15 }), [status, deliveryDate, page])
  const [open, setOpen] = useState<string | null>(null)

  return (
    <div>
      <PageHeader title={staff ? 'Order Management' : 'My Orders'} subtitle={staff ? 'Confirm, dispatch and track flower deliveries.' : 'Orders you placed, including those made through the assistant.'} />
      <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-3">
        <Select label="Status" value={status} onChange={(e) => { setStatus(e.target.value as OrderStatus | ''); setPage(0) }}>
          <option value="">All</option>
          {Object.keys(NEXT).map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
        </Select>
        <Input label="Delivery date" type="date" value={deliveryDate} onChange={(e) => { setDeliveryDate(e.target.value); setPage(0) }} />
      </Card>
      <Card>
        {list.error && <div className="p-4"><ErrorBanner message={list.error} onRetry={list.reload} /></div>}
        {list.loading ? (
          <Spinner />
        ) : !list.data?.content.length ? (
          <EmptyState title="No orders" description="Ask the Florist Assistant to send some flowers." icon={<ClipboardList className="h-6 w-6" />} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b border-line text-left text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Order</th>
                  {staff && <th className="px-4 py-3 font-medium">Customer</th>}
                  <th className="px-4 py-3 font-medium">Recipient</th>
                  <th className="px-4 py-3 font-medium">Delivery</th>
                  <th className="px-4 py-3 font-medium">Total</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.data.content.map((o) => (
                  <tr key={o.id} className="hover:bg-surface-2/50">
                    <td className="px-4 py-3">
                      <span className="font-mono text-xs">{o.orderCode}</span>
                      <div className="text-xs text-muted">{formatDateTime(o.createdAt)}</div>
                    </td>
                    {staff && <td className="px-4 py-3">{o.customerName}</td>}
                    <td className="px-4 py-3">{o.recipientName}<div className="text-xs text-muted">{o.city}</div></td>
                    <td className="px-4 py-3">{formatDate(o.deliveryDate)}<div className="text-xs text-muted">{titleCase(o.deliverySlot)}</div></td>
                    <td className="px-4 py-3 tabular-nums">{formatMoney(o.total, o.currency)}</td>
                    <td className="px-4 py-3"><StatusBadge status={o.status} /></td>
                    <td className="px-4 py-3 text-right">
                      <Button size="sm" variant="outline" icon={<Eye className="h-3.5 w-3.5" />} onClick={() => setOpen(o.orderCode)}>View</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && <Pagination page={list.data.page} totalPages={list.data.totalPages} totalElements={list.data.totalElements} onChange={setPage} />}
      </Card>
      {open && <OrderModal code={open} staff={staff} onClose={() => setOpen(null)} onChanged={list.reload} />}
    </div>
  )
}

function OrderModal({ code, staff, onClose, onChanged }: { code: string; staff: boolean; onClose: () => void; onChanged: () => void }) {
  const toast = useToast()
  const order = useAsync(() => floristService.order(code), [code])
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [busy, setBusy] = useState(false)

  const act = async (fn: () => Promise<Order>, msg: string) => {
    setBusy(true)
    try {
      order.setData(await fn())
      toast.success(msg)
      onChanged()
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setBusy(false)
      setConfirmCancel(false)
    }
  }

  const o = order.data
  return (
    <Modal open onClose={onClose} title={`Order ${code}`} wide
      footer={o && (
        <>
          {staff && NEXT[o.status].filter((s) => s !== 'CANCELLED').map((s) => (
            <Button key={s} loading={busy} onClick={() => act(() => floristService.setOrderStatus(code, s), `Order marked ${titleCase(s).toLowerCase()}`)}>Mark {titleCase(s)}</Button>
          ))}
          {(staff ? NEXT[o.status].includes('CANCELLED') : o.cancellable) && (
            <Button variant="danger" onClick={() => setConfirmCancel(true)}>Cancel order</Button>
          )}
          <Button variant="outline" onClick={onClose}>Close</Button>
        </>
      )}
    >
      {order.loading && <Spinner />}
      {order.error && <ErrorBanner message={order.error} />}
      {o && (
        <div className="space-y-3">
          <OrderCard action="details" order={o} />
          <div className="grid gap-2 text-sm sm:grid-cols-2">
            <p><span className="text-muted">Customer:</span> {o.customerName} · {o.customerPhone}</p>
            <p><span className="text-muted">Recipient phone:</span> {o.deliveryAddress.recipientPhone}</p>
            {o.deliveryAddress.instructions && <p className="sm:col-span-2"><span className="text-muted">Instructions:</span> {o.deliveryAddress.instructions}</p>}
          </div>
          {!staff && !o.cancellable && (o.status === 'PENDING' || o.status === 'CONFIRMED') && (
            <p className="text-xs text-muted">This order can no longer be cancelled online (less than 24 hours before delivery). Please contact the shop.</p>
          )}
        </div>
      )}
      <ConfirmDialog open={confirmCancel} title="Cancel this order?" message="Items will be returned to stock. This cannot be undone." confirmLabel="Cancel order" danger loading={busy}
        onConfirm={() => act(() => floristService.cancelOrder(code), 'Order cancelled')} onClose={() => setConfirmCancel(false)} />
    </Modal>
  )
}
