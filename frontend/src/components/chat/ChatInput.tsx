import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { SendHorizonal } from 'lucide-react'

export function ChatInput({ onSend, disabled, sendOnEnter, placeholder }: { onSend: (text: string) => void; disabled?: boolean; sendOnEnter: boolean; placeholder: string }) {
  const [text, setText] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 160) + 'px'
  }, [text])

  const submit = () => {
    if (!text.trim() || disabled) return
    onSend(text)
    setText('')
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      const wantsSend = sendOnEnter ? !e.shiftKey : e.ctrlKey || e.metaKey
      if (wantsSend) {
        e.preventDefault()
        submit()
      }
    }
  }

  return (
    <div className="flex items-end gap-2 rounded-2xl border border-line bg-surface p-2 shadow-sm focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-500/15">
      <textarea
        ref={ref}
        rows={1}
        value={text}
        maxLength={4000}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        aria-label="Message"
        className="max-h-40 flex-1 resize-none bg-transparent px-2 py-2 text-sm outline-none placeholder:text-muted/70"
      />
      <button
        onClick={submit}
        disabled={disabled || !text.trim()}
        aria-label="Send message"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white transition hover:bg-indigo-700 disabled:opacity-40"
      >
        <SendHorizonal className="h-4 w-4" />
      </button>
    </div>
  )
}
