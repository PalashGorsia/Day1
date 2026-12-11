import { Link } from 'react-router-dom'
import { ArrowRight, CalendarDays, ClipboardList, Flower2, Package, Stethoscope, Truck, Users } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useAsync } from '../hooks/useAsync'
import { clinicService } from '../services/clinicService'
import { floristService } from '../services/floristService'
import { conversationService } from '../services/agentService'
import { isStaff } from '../utils/roles'
import { formatDate, formatMoney, relativeTime, todayIso } from '../utils/format'
import { Card, EmptyState, PageHeader, Spinner, StatCard } from '../components/ui/Card'
import { StatusBadge } from '../components/ui/StatusBadge'
import { AgentAvatar } from '../components/chat/AgentAvatar'

export default function DashboardPage() {
  const { user } = useAuth()
  const staff = isStaff(user)

  const appts = useAsync(() => clinicService.appointments({ from: todayIso(), size: 5 }), [])
  const orders = useAsync(() => floristService.orders({ size: 5 }), [])
  const convos = useAsync(() => conversationService.list({ size: 5 }), [])
  const stats = useAsync(
    () => (staff ? Promise.all([clinicService.stats(), floristService.stats()]) : Promise.resolve(null)),
    [staff],
  )

  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'

  return (
    <div>
      <PageHeader title={`${greeting}, ${user?.fullName.split(' ')[0]}`} subtitle={staff ? 'Here is what is happening across the clinic and the flower shop.' : 'What would you like to do today?'} />

      {staff && stats.data && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Appointments today" value={stats.data[0].appointmentsToday} icon={<CalendarDays className="h-5 w-5" />} tone="teal" />
          <StatCard label="Upcoming active appointments" value={stats.data[0].activeAppointments} icon={<Users className="h-5 w-5" />} tone="indigo" />
          <StatCard label="Open flower orders" value={stats.data[1].openOrders} icon={<Truck className="h-5 w-5" />} tone="rose" />
          <StatCard label="Low-stock products" value={stats.data[1].lowStockProducts} icon={<Package className="h-5 w-5" />} tone="amber" />
        </div>
      )}

      <div className="mb-6 grid gap-4 md:grid-cols-2">
        {[
          { agent: 'CLINIC' as const, to: '/chat/clinic', title: 'Clinic AI Assistant', text: 'Find a specialist and book, reschedule or cancel appointments.', icon: Stethoscope, cls: 'from-teal-500/10 to-sky-500/10' },
          { agent: 'FLORIST' as const, to: '/chat/florist', title: 'Florist AI Assistant', text: 'Get recommendations, order bouquets and track deliveries.', icon: Flower2, cls: 'from-rose-500/10 to-fuchsia-500/10' },
        ].map((a) => (
          <Link key={a.to} to={a.to} className={`group rounded-2xl border border-line bg-gradient-to-br ${a.cls} p-5 transition hover:shadow-md`}>
            <div className="flex items-center gap-3">
              <AgentAvatar agent={a.agent} size="md" />
              <div className="flex-1">
                <p className="font-semibold">{a.title}</p>
                <p className="text-sm text-muted">{a.text}</p>
              </div>
              <ArrowRight className="h-5 w-5 text-muted transition group-hover:translate-x-1 group-hover:text-fg" />
            </div>
          </Link>
        ))}
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-1">
          <div className="flex items-center justify-between border-b border-line px-5 py-3">
            <h2 className="font-semibold">{staff ? 'Upcoming appointments' : 'My upcoming appointments'}</h2>
            <Link to="/clinic/appointments" className="text-xs text-indigo-600 hover:underline">View all</Link>
          </div>
          {appts.loading ? <Spinner /> : appts.data?.content.length ? (
            <ul className="divide-y divide-line">
              {appts.data.content.map((a) => (
                <li key={a.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                  <CalendarDays className="h-4 w-4 text-teal-600" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{formatDate(a.date)} · {a.startTime}</p>
                    <p className="truncate text-xs text-muted">{a.doctorName}{staff ? ` · ${a.patientName}` : ''}</p>
                  </div>
                  <StatusBadge status={a.status} />
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No upcoming appointments" action={<Link className="text-sm text-indigo-600" to="/chat/clinic">Book with Clara →</Link>} />
          )}
        </Card>

        <Card>
          <div className="flex items-center justify-between border-b border-line px-5 py-3">
            <h2 className="font-semibold">{staff ? 'Latest orders' : 'My recent orders'}</h2>
            <Link to="/florist/orders" className="text-xs text-indigo-600 hover:underline">View all</Link>
          </div>
          {orders.loading ? <Spinner /> : orders.data?.content.length ? (
            <ul className="divide-y divide-line">
              {orders.data.content.map((o) => (
                <li key={o.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                  <ClipboardList className="h-4 w-4 text-rose-600" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{o.orderCode} · {formatMoney(o.total, o.currency)}</p>
                    <p className="truncate text-xs text-muted">To {o.recipientName} · {formatDate(o.deliveryDate)}</p>
                  </div>
                  <StatusBadge status={o.status} />
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No orders yet" action={<Link className="text-sm text-indigo-600" to="/chat/florist">Shop with Flora →</Link>} />
          )}
        </Card>

        <Card>
          <div className="flex items-center justify-between border-b border-line px-5 py-3">
            <h2 className="font-semibold">Recent conversations</h2>
            <Link to="/history" className="text-xs text-indigo-600 hover:underline">History</Link>
          </div>
          {convos.loading ? <Spinner /> : convos.data?.content.length ? (
            <ul className="divide-y divide-line">
              {convos.data.content.map((c) => (
                <li key={c.id}>
                  <Link to={`/chat/${c.agentType.toLowerCase()}?c=${c.id}`} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-surface-2">
                    <AgentAvatar agent={c.agentType} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{c.title}</p>
                      <p className="text-xs text-muted">{relativeTime(c.updatedAt)}</p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No conversations yet" description="Start chatting with an assistant." />
          )}
        </Card>
      </div>
    </div>
  )
}
