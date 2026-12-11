import { Outlet } from 'react-router-dom'
import { Bot, Flower2, Stethoscope } from 'lucide-react'

export default function AuthLayout() {
  return (
    <div className="grid min-h-full lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-600 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="flex items-center gap-2 text-lg font-semibold">
          <Bot className="h-6 w-6" /> AgentHub
        </div>
        <div>
          <h2 className="text-4xl font-semibold leading-tight">Two AI assistants.<br />Real bookings. Real orders.</h2>
          <p className="mt-4 max-w-md text-white/80">
            Book doctor appointments with Clara, or send beautiful flowers with Flora — every answer is checked against live availability, prices and stock.
          </p>
          <div className="mt-8 grid max-w-md grid-cols-2 gap-3">
            <div className="rounded-2xl bg-white/10 p-4 backdrop-blur">
              <Stethoscope className="h-5 w-5" />
              <p className="mt-2 text-sm font-medium">Clinic receptionist</p>
              <p className="text-xs text-white/70">Doctors, slots, bookings</p>
            </div>
            <div className="rounded-2xl bg-white/10 p-4 backdrop-blur">
              <Flower2 className="h-5 w-5" />
              <p className="mt-2 text-sm font-medium">Florist assistant</p>
              <p className="text-xs text-white/70">Bouquets, delivery, tracking</p>
            </div>
          </div>
        </div>
        <p className="text-xs text-white/60">Your data stays private — AI keys never leave the server.</p>
      </div>
      <div className="flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-sm">
          <Outlet />
        </div>
      </div>
    </div>
  )
}
