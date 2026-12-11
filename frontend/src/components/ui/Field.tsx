import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { cn } from '../../utils/cn'

const control =
  'w-full rounded-lg border border-line bg-surface px-3 text-sm text-fg placeholder:text-muted/70 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60'

interface Wrap {
  label?: string
  error?: string
  hint?: ReactNode
}

function FieldWrap({ id, label, error, hint, children }: Wrap & { id: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={id} className="block text-sm font-medium text-fg">
          {label}
        </label>
      )}
      {children}
      {error ? <p className="text-xs text-red-600">{error}</p> : hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </div>
  )
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & Wrap>(
  ({ label, error, hint, className, id, ...rest }, ref) => {
    const auto = useId()
    const fid = id ?? auto
    return (
      <FieldWrap id={fid} label={label} error={error} hint={hint}>
        <input ref={ref} id={fid} aria-invalid={!!error} className={cn(control, 'h-10', error && 'border-red-500', className)} {...rest} />
      </FieldWrap>
    )
  },
)
Input.displayName = 'Input'

export function Select({ label, error, hint, className, id, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & Wrap) {
  const auto = useId()
  const fid = id ?? auto
  return (
    <FieldWrap id={fid} label={label} error={error} hint={hint}>
      <select id={fid} className={cn(control, 'h-10 pr-8', className)} {...rest}>
        {children}
      </select>
    </FieldWrap>
  )
}

export function Textarea({ label, error, hint, className, id, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & Wrap) {
  const auto = useId()
  const fid = id ?? auto
  return (
    <FieldWrap id={fid} label={label} error={error} hint={hint}>
      <textarea id={fid} className={cn(control, 'min-h-[80px] py-2', className)} {...rest} />
    </FieldWrap>
  )
}

export function Toggle({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 py-2">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        {description && <span className="block text-xs text-muted">{description}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors', checked ? 'bg-indigo-600' : 'bg-line')}
      >
        <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-5' : 'translate-x-0.5')} />
      </button>
    </label>
  )
}
