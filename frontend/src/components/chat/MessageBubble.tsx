import type { ReactNode } from 'react'
import { AlertCircle, RotateCcw } from 'lucide-react'
import type { ChatMessage } from '../../types'
import { cn } from '../../utils/cn'
import { RichText } from './RichText'
import { UiBlockRenderer } from './blocks/UiBlockRenderer'

interface Props {
  message: ChatMessage
  avatar: ReactNode
  onAction: (text: string) => void
  onRetry?: () => void
  busy?: boolean
  compact?: boolean
}

export function MessageBubble({ message: m, avatar, onAction, onRetry, busy, compact }: Props) {
  const isUser = m.role === 'user'
  return (
    <div className={cn('animate-fade-up flex gap-3', isUser && 'flex-row-reverse')}>
      {!isUser && <div className="mt-0.5 shrink-0">{avatar}</div>}
      <div className={cn('flex min-w-0 max-w-[min(100%,46rem)] flex-col gap-2', isUser ? 'items-end' : 'items-start', !isUser && 'flex-1')}>
        {m.content && (
          <div
            className={cn(
              'rounded-2xl text-sm',
              compact ? 'px-3 py-2' : 'px-4 py-2.5',
              isUser ? 'rounded-br-sm bg-indigo-600 text-white' : 'rounded-bl-sm border border-line bg-surface',
              m.failed && 'opacity-70',
            )}
          >
            {isUser ? <p className="whitespace-pre-wrap break-words">{m.content}</p> : <RichText text={m.content} />}
          </div>
        )}
        {m.uiBlocks?.map((b, i) => (
          <div key={i} className="w-full">
            <UiBlockRenderer block={b} onAction={onAction} disabled={busy} />
          </div>
        ))}
        {m.failed && (
          <div className="flex items-center gap-2 text-xs text-red-600">
            <AlertCircle className="h-3.5 w-3.5" /> Not delivered
            {onRetry && (
              <button onClick={onRetry} disabled={busy} className="inline-flex items-center gap-1 font-medium underline">
                <RotateCcw className="h-3 w-3" /> Retry
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
