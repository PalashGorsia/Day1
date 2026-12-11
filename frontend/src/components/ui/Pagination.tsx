import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from './Button'

export function Pagination({ page, totalPages, totalElements, onChange }: { page: number; totalPages: number; totalElements: number; onChange: (p: number) => void }) {
  if (totalPages <= 1) return <p className="px-4 py-3 text-xs text-muted">{totalElements} result(s)</p>
  return (
    <div className="flex items-center justify-between px-4 py-3 text-xs text-muted">
      <span>
        Page {page + 1} of {totalPages} · {totalElements} result(s)
      </span>
      <div className="flex gap-1">
        <Button size="sm" variant="outline" disabled={page === 0} onClick={() => onChange(page - 1)} aria-label="Previous page" icon={<ChevronLeft className="h-4 w-4" />} />
        <Button size="sm" variant="outline" disabled={page + 1 >= totalPages} onClick={() => onChange(page + 1)} aria-label="Next page" icon={<ChevronRight className="h-4 w-4" />} />
      </div>
    </div>
  )
}
