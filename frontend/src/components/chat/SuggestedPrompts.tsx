import { Sparkles } from 'lucide-react'

export function SuggestedPrompts({ prompts, onPick, disabled, scroll }: { prompts: string[]; onPick: (p: string) => void; disabled?: boolean; scroll?: boolean }) {
  if (!prompts.length) return null
  return (
    <div className={scroll ? '-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]' : 'flex flex-wrap gap-2'}>
      {prompts.map((p) => (
        <button
          key={p}
          disabled={disabled}
          onClick={() => onPick(p)}
          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-surface px-3 py-1.5 text-xs text-fg transition hover:border-indigo-400 hover:bg-indigo-50 disabled:opacity-50 dark:hover:bg-indigo-950/40"
        >
          <Sparkles className="h-3 w-3 text-indigo-500" />
          {p}
        </button>
      ))}
    </div>
  )
}
