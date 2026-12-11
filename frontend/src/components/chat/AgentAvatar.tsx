import { Flower2, Stethoscope } from 'lucide-react'
import type { AgentType } from '../../types'
import { cn } from '../../utils/cn'

export const AGENT_THEME: Record<AgentType, { name: string; short: string; gradient: string; soft: string; text: string }> = {
  CLINIC: {
    name: 'Clinic AI Assistant',
    short: 'Clara',
    gradient: 'from-teal-500 to-sky-600',
    soft: 'bg-teal-50 dark:bg-teal-950/30',
    text: 'text-teal-700 dark:text-teal-300',
  },
  FLORIST: {
    name: 'Florist AI Assistant',
    short: 'Flora',
    gradient: 'from-rose-500 to-fuchsia-600',
    soft: 'bg-rose-50 dark:bg-rose-950/30',
    text: 'text-rose-700 dark:text-rose-300',
  },
}

export function AgentAvatar({ agent, size = 'md' }: { agent: AgentType; size?: 'sm' | 'md' | 'lg' }) {
  const Icon = agent === 'CLINIC' ? Stethoscope : Flower2
  const s = { sm: 'h-7 w-7', md: 'h-9 w-9', lg: 'h-14 w-14' }[size]
  const i = { sm: 'h-3.5 w-3.5', md: 'h-4.5 w-4.5', lg: 'h-7 w-7' }[size]
  return (
    <div className={cn('flex items-center justify-center rounded-full bg-gradient-to-br text-white shadow-sm', AGENT_THEME[agent].gradient, s)}>
      <Icon className={i} />
    </div>
  )
}
