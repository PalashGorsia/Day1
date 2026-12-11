import { AlertTriangle, Gift, MapPin, PackageCheck, PackageX, ShoppingBag, Truck } from 'lucide-react'
import type { Order, OrderSummary, Product, Quote } from '../../../types'
import { formatDate, formatMoney, titleCase } from '../../../utils/format'
import { StatusBadge } from '../../ui/StatusBadge'
import { cn } from '../../../utils/cn'

type Act = (text: string) => void

export function ProductImage({ src, alt, className }: { src?: string; alt: string; className?: string }) {
  return src ? (
    <img src={src} alt={alt} loading="lazy" className={cn('object-cover', className)} />
  ) : (
    <div className={cn('flex items-center justify-center bg-rose-50 text-rose-300 dark:bg-rose-950/30', className)}>
      <ShoppingBag className="h-8 w-8" />
    </div>
  )
}

export function ProductCards({ products, currency = 'USD', note, onAction, disabled }: { products: Product[]; currency?: string; note?: string; onAction: Act; disabled?: boolean }) {
  return (
    <div className="space-y-2">
      {note && (
        <p className="flex items-start gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {note}
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {products.map((p) => (
          <div key={p.id} className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface">
            <ProductImage src={p.imageUrl} alt={p.name} className="h-32 w-full" />
            <div className="flex flex-1 flex-col p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-semibold leading-tight">{p.name}</p>
                <span className="text-sm font-semibold text-rose-600 dark:text-rose-300">{formatMoney(p.price, currency)}</span>
              </div>
              <p className="mt-1 line-clamp-2 text-xs text-muted">{p.description}</p>
              <div className="mt-2 flex flex-wrap gap-1">
                {p.occasions?.slice(0, 3).map((o) => (
                  <span key={o} className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                    {titleCase(o)}
                  </span>
                ))}
              </div>
              <p className={cn('mt-2 text-[11px]', p.inStock ? 'text-emerald-600' : 'text-red-600')}>
                {p.inStock ? (p.stock <= 5 ? `Only ${p.stock} left` : 'In stock') : 'Out of stock'}
              </p>
              <div className="mt-auto flex gap-1.5 pt-3">
                <button
                  disabled={disabled || !p.inStock}
                  onClick={() => onAction(`I'd like 1 × ${p.name} (product #${p.id}).`)}
                  className="flex-1 rounded-lg bg-rose-600 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-40"
                >
                  Add to order
                </button>
                <button
                  disabled={disabled}
                  onClick={() => onAction(`Tell me more about ${p.name} (product #${p.id}).`)}
                  className="rounded-lg border border-line px-2.5 py-1.5 text-xs hover:bg-surface-2 disabled:opacity-40"
                >
                  Details
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function QuoteCard({ quote: q }: { quote: Quote }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <p className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <ShoppingBag className="h-4 w-4 text-rose-600" /> Order summary
      </p>
      <table className="w-full text-sm">
        <tbody>
          {q.lines.map((l) => (
            <tr key={l.productId} className="border-b border-line last:border-0">
              <td className="py-1.5">
                {l.quantity} × {l.productName}
                {!l.available && <span className="ml-1 text-xs text-red-600">(unavailable)</span>}
              </td>
              <td className="py-1.5 text-right tabular-nums">{formatMoney(l.lineTotal, q.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="mt-3 space-y-1 border-t border-line pt-3 text-sm">
        <div className="flex justify-between text-muted">
          <dt>Subtotal</dt>
          <dd className="tabular-nums">{formatMoney(q.subtotal, q.currency)}</dd>
        </div>
        <div className="flex justify-between text-muted">
          <dt>Delivery</dt>
          <dd className="tabular-nums">{Number(q.deliveryFee) === 0 ? 'Free' : formatMoney(q.deliveryFee, q.currency)}</dd>
        </div>
        <div className="flex justify-between text-base font-semibold">
          <dt>Total</dt>
          <dd className="tabular-nums">{formatMoney(q.total, q.currency)}</dd>
        </div>
      </dl>
      {Number(q.deliveryFee) > 0 && (
        <p className="mt-2 text-[11px] text-muted">Free delivery on orders from {formatMoney(q.freeDeliveryThreshold, q.currency)}.</p>
      )}
      {q.issues?.length > 0 && (
        <ul className="mt-3 space-y-1 rounded-lg bg-red-50 p-2 text-xs text-red-700 dark:bg-red-950/30 dark:text-red-300">
          {q.issues.map((i) => (
            <li key={i} className="flex gap-1.5">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> {i}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const ORDER_ACTIONS = {
  placed: { title: 'Order placed', icon: PackageCheck, tone: 'border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/30', iconTone: 'text-emerald-600' },
  cancelled: { title: 'Order cancelled', icon: PackageX, tone: 'border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/30', iconTone: 'text-red-600' },
  details: { title: 'Order status', icon: Truck, tone: 'border-line bg-surface', iconTone: 'text-rose-600' },
} as const

export function OrderCard({ action, order: o }: { action: keyof typeof ORDER_ACTIONS; order: Order }) {
  const meta = ORDER_ACTIONS[action] ?? ORDER_ACTIONS.details
  const Icon = meta.icon
  const a = o.deliveryAddress
  return (
    <div className={cn('rounded-xl border p-4', meta.tone)}>
      <div className="flex items-center gap-2">
        <Icon className={cn('h-5 w-5', meta.iconTone)} />
        <p className="font-semibold">{meta.title}</p>
        <span className="ml-auto">
          <StatusBadge status={o.status} />
        </span>
      </div>
      <p className="mt-3 text-xs text-muted">Order ID</p>
      <p className="font-mono font-semibold tracking-wide">{o.orderCode}</p>
      <ul className="mt-3 space-y-1 text-sm">
        {o.items.map((i) => (
          <li key={i.productId} className="flex justify-between">
            <span>
              {i.quantity} × {i.productName}
            </span>
            <span className="tabular-nums">{formatMoney(i.lineTotal, o.currency)}</span>
          </li>
        ))}
        <li className="flex justify-between text-muted">
          <span>Delivery</span>
          <span className="tabular-nums">{Number(o.deliveryFee) === 0 ? 'Free' : formatMoney(o.deliveryFee, o.currency)}</span>
        </li>
        <li className="flex justify-between border-t border-line pt-1 font-semibold">
          <span>Total</span>
          <span className="tabular-nums">{formatMoney(o.total, o.currency)}</span>
        </li>
      </ul>
      <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <p className="flex gap-1.5">
          <Truck className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
          <span>
            {formatDate(o.deliveryDate)}
            <br />
            <span className="text-xs text-muted">{o.deliveryWindow}</span>
          </span>
        </p>
        <p className="flex gap-1.5">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
          <span>
            {a.recipientName}
            <br />
            <span className="text-xs text-muted">
              {a.line1}
              {a.line2 ? `, ${a.line2}` : ''}, {a.city} {a.postalCode}
            </span>
          </span>
        </p>
      </div>
      {o.giftMessage && (
        <p className="mt-2 flex gap-1.5 text-xs italic text-muted">
          <Gift className="h-3.5 w-3.5" /> “{o.giftMessage}”
        </p>
      )}
    </div>
  )
}

export function OrderList({ orders, onAction, disabled }: { orders: OrderSummary[]; onAction: Act; disabled?: boolean }) {
  return (
    <div className="divide-y divide-line rounded-xl border border-line bg-surface">
      {orders.map((o) => (
        <button
          key={o.orderCode}
          disabled={disabled}
          onClick={() => onAction(`Track order ${o.orderCode}.`)}
          className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-surface-2 disabled:opacity-60"
        >
          <Truck className="h-4 w-4 text-rose-600" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              {o.orderCode} · {formatMoney(o.total, o.currency)}
            </p>
            <p className="truncate text-xs text-muted">
              To {o.recipientName}, {o.city} · {formatDate(o.deliveryDate)}
            </p>
          </div>
          <StatusBadge status={o.status} />
        </button>
      ))}
    </div>
  )
}
