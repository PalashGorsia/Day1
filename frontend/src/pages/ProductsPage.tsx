import { useRef, useState } from 'react'
import { ImageUp, Layers, Pencil, Plus, Search, ShoppingBag, Trash2 } from 'lucide-react'
import type { Category, Product } from '../types'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { useAsync } from '../hooks/useAsync'
import { useDebounce } from '../hooks/useDebounce'
import { floristService, type ProductInput } from '../services/floristService'
import { errorMessage, toApiError } from '../services/api'
import { isStaff } from '../utils/roles'
import { formatMoney, titleCase } from '../utils/format'
import { Badge, Card, EmptyState, ErrorBanner, PageHeader, Spinner } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Input, Select, Textarea, Toggle } from '../components/ui/Field'
import { ConfirmDialog, Modal } from '../components/ui/Modal'
import { ProductImage } from '../components/chat/blocks/FloristBlocks'

const OCCASIONS = ['birthday', 'anniversary', 'romance', 'valentines', 'wedding', 'sympathy', 'get-well', 'thank-you', 'congratulations', 'new-baby', 'mothers-day', 'everyday']

interface Form extends ProductInput {
  occasions: string[]
}

export default function ProductsPage() {
  const { user } = useAuth()
  const staff = isStaff(user)
  const toast = useToast()
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  const [occasion, setOccasion] = useState('')
  const [showInactive, setShowInactive] = useState(false)
  const dq = useDebounce(q)
  const categories = useAsync(() => floristService.categories(), [])
  const products = useAsync(
    () => floristService.products({ q: dq || undefined, category: category || undefined, occasion: occasion || undefined, activeOnly: !showInactive }),
    [dq, category, occasion, showInactive],
  )

  const [editing, setEditing] = useState<Product | 'new' | null>(null)
  const [form, setForm] = useState<Form>({ categoryId: 0, name: '', price: 0, occasions: [] })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [toDelete, setToDelete] = useState<Product | null>(null)
  const [stockFor, setStockFor] = useState<Product | null>(null)
  const [stockValue, setStockValue] = useState(0)
  const [catsOpen, setCatsOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const [uploadFor, setUploadFor] = useState<Product | null>(null)

  const open = (p: Product | 'new') => {
    setErrors({})
    setEditing(p)
    setForm(
      p === 'new'
        ? { categoryId: categories.data?.[0]?.id ?? 0, name: '', description: '', price: 0, imageUrl: '', bouquet: true, bouquetDetails: '', active: true, occasions: [], stock: 10, reorderLevel: 5 }
        : { categoryId: p.categoryId, name: p.name, description: p.description ?? '', price: Number(p.price), imageUrl: p.imageUrl ?? '', bouquet: p.bouquet, bouquetDetails: p.bouquetDetails ?? '', active: p.active, occasions: [...p.occasions], stock: p.stock, reorderLevel: p.reorderLevel },
    )
  }

  const save = async () => {
    setSaving(true)
    setErrors({})
    try {
      if (editing === 'new') await floristService.createProduct(form)
      else if (editing) await floristService.updateProduct(editing.id, form)
      toast.success(editing === 'new' ? 'Product created' : 'Product updated')
      setEditing(null)
      products.reload()
    } catch (e) {
      const err = toApiError(e)
      if (err.fieldErrors) setErrors(err.fieldErrors)
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  const saveStock = async () => {
    if (!stockFor) return
    try {
      await floristService.updateStock(stockFor.id, stockValue)
      toast.success('Stock updated')
      setStockFor(null)
      products.reload()
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  const remove = async () => {
    if (!toDelete) return
    try {
      const res = await floristService.deleteProduct(toDelete.id)
      toast.success(res.message)
      products.reload()
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setToDelete(null)
    }
  }

  const onFile = async (file?: File) => {
    if (!file || !uploadFor) return
    try {
      await floristService.uploadImage(uploadFor.id, file)
      toast.success('Image uploaded')
      products.reload()
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setUploadFor(null)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  return (
    <div>
      <PageHeader
        title={staff ? 'Product Management' : 'Flower Catalogue'}
        subtitle={staff ? 'Manage flowers, bouquets, prices, images and inventory.' : 'Browse our flowers — ask Flora to order any of them for delivery.'}
        actions={staff && (
          <>
            <Button variant="outline" icon={<Layers className="h-4 w-4" />} onClick={() => setCatsOpen(true)}>Categories</Button>
            <Button icon={<Plus className="h-4 w-4" />} onClick={() => open('new')} disabled={!categories.data?.length}>Add product</Button>
          </>
        )}
      />
      <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative">
          <Search className="absolute left-3 top-[34px] h-4 w-4 text-muted" />
          <Input label="Search" placeholder="Roses, lilies…" className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories</option>
          {categories.data?.map((c) => <option key={c.id} value={c.slug}>{c.name}</option>)}
        </Select>
        <Select label="Occasion" value={occasion} onChange={(e) => setOccasion(e.target.value)}>
          <option value="">Any occasion</option>
          {OCCASIONS.map((o) => <option key={o} value={o}>{titleCase(o)}</option>)}
        </Select>
        {staff && <div className="self-end"><Toggle label="Show inactive" checked={showInactive} onChange={setShowInactive} /></div>}
      </Card>

      {products.error && <ErrorBanner message={products.error} onRetry={products.reload} />}
      {products.loading ? (
        <Spinner />
      ) : !products.data?.length ? (
        <Card><EmptyState title="No products found" icon={<ShoppingBag className="h-6 w-6" />} /></Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {products.data.map((p) => (
            <Card key={p.id} className="flex flex-col overflow-hidden">
              <ProductImage src={p.imageUrl} alt={p.name} className="h-40 w-full" />
              <div className="flex flex-1 flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold leading-tight">{p.name}</p>
                  <span className="font-semibold text-rose-600 dark:text-rose-300">{formatMoney(p.price)}</span>
                </div>
                <p className="mt-0.5 text-xs text-muted">{p.categoryName}{p.bouquet ? ' · Bouquet' : ''}</p>
                <p className="mt-2 line-clamp-2 text-sm text-muted">{p.description}</p>
                {p.bouquetDetails && <p className="mt-1 text-xs italic text-muted">{p.bouquetDetails}</p>}
                <div className="mt-2 flex flex-wrap gap-1">
                  {p.occasions.map((o) => <Badge key={o} tone="pink">{titleCase(o)}</Badge>)}
                </div>
                <div className="mt-auto flex items-center gap-2 pt-3 text-xs">
                  {!p.active ? <Badge>Inactive</Badge> : p.stock === 0 ? <Badge tone="red">Out of stock</Badge> : p.stock <= p.reorderLevel ? <Badge tone="amber">Low stock: {p.stock}</Badge> : <Badge tone="green">In stock{staff ? `: ${p.stock}` : ''}</Badge>}
                </div>
                {staff && (
                  <div className="mt-3 flex gap-1 border-t border-line pt-3">
                    <Button size="sm" variant="outline" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => open(p)}>Edit</Button>
                    <Button size="sm" variant="outline" onClick={() => { setStockFor(p); setStockValue(p.stock) }}>Stock</Button>
                    <Button size="sm" variant="ghost" aria-label="Upload image" icon={<ImageUp className="h-3.5 w-3.5" />} onClick={() => { setUploadFor(p); fileRef.current?.click() }} />
                    <Button size="sm" variant="ghost" aria-label={`Delete ${p.name}`} icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setToDelete(p)} />
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />

      <Modal open={!!editing} wide onClose={() => setEditing(null)} title={editing === 'new' ? 'Add product' : 'Edit product'} footer={<><Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button><Button loading={saving} onClick={save}>Save</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} error={errors.name} />
          <Select label="Category" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: Number(e.target.value) })}>
            {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Input label="Price" type="number" min={0.01} step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: Number(e.target.value) })} error={errors.price} />
          <Input label="Image URL" placeholder="/images/flowers/… or https://…" value={form.imageUrl} onChange={(e) => setForm({ ...form, imageUrl: e.target.value })} hint="Or upload an image from the product card after saving." />
          {editing === 'new' && <Input label="Initial stock" type="number" min={0} value={form.stock} onChange={(e) => setForm({ ...form, stock: Number(e.target.value) })} />}
          <Input label="Reorder level" type="number" min={0} value={form.reorderLevel} onChange={(e) => setForm({ ...form, reorderLevel: Number(e.target.value) })} />
          <div className="sm:col-span-2"><Textarea label="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
          <div className="sm:col-span-2 grid gap-2 sm:grid-cols-2">
            <Toggle label="Bouquet" checked={!!form.bouquet} onChange={(v) => setForm({ ...form, bouquet: v })} />
            <Toggle label="Active (for sale)" checked={!!form.active} onChange={(v) => setForm({ ...form, active: v })} />
          </div>
          {form.bouquet && <div className="sm:col-span-2"><Input label="Bouquet details" placeholder="12 red roses, eucalyptus…" value={form.bouquetDetails} onChange={(e) => setForm({ ...form, bouquetDetails: e.target.value })} /></div>}
          <div className="sm:col-span-2">
            <p className="mb-1.5 text-sm font-medium">Occasions</p>
            <div className="flex flex-wrap gap-1.5">
              {OCCASIONS.map((o) => {
                const on = form.occasions.includes(o)
                return (
                  <button key={o} type="button" onClick={() => setForm({ ...form, occasions: on ? form.occasions.filter((x) => x !== o) : [...form.occasions, o] })} className={`rounded-full border px-2.5 py-1 text-xs ${on ? 'border-rose-500 bg-rose-500 text-white' : 'border-line hover:border-rose-300'}`}>
                    {titleCase(o)}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </Modal>

      <Modal open={!!stockFor} onClose={() => setStockFor(null)} title={`Stock · ${stockFor?.name ?? ''}`} footer={<><Button variant="outline" onClick={() => setStockFor(null)}>Cancel</Button><Button onClick={saveStock}>Save</Button></>}>
        <Input label="Quantity available" type="number" min={0} value={stockValue} onChange={(e) => setStockValue(Number(e.target.value))} />
      </Modal>

      <ConfirmDialog open={!!toDelete} title="Delete product?" message={`${toDelete?.name} will be deleted. Products with order history are deactivated instead.`} confirmLabel="Delete" danger onConfirm={remove} onClose={() => setToDelete(null)} />
      {catsOpen && <CategoriesModal categories={categories.data ?? []} onClose={() => setCatsOpen(false)} onChanged={categories.reload} />}
    </div>
  )
}

function CategoriesModal({ categories, onClose, onChanged }: { categories: Category[]; onClose: () => void; onChanged: () => void }) {
  const toast = useToast()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn()
      toast.success(msg)
      onChanged()
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }
  return (
    <Modal open onClose={onClose} title="Categories">
      <ul className="mb-4 divide-y divide-line rounded-xl border border-line">
        {categories.map((c) => (
          <li key={c.id} className="flex items-center justify-between px-3 py-2 text-sm">
            <span>{c.name} <span className="text-xs text-muted">/{c.slug}</span></span>
            <button className="text-muted hover:text-red-600" aria-label={`Delete ${c.name}`} onClick={() => run(() => floristService.deleteCategory(c.id), 'Category deleted')}>
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
      <div className="space-y-3">
        <Input label="New category" value={name} onChange={(e) => setName(e.target.value)} />
        <Input label="Description" value={description} onChange={(e) => setDescription(e.target.value)} />
        <Button disabled={!name.trim()} onClick={() => run(async () => { await floristService.createCategory(name.trim(), description || undefined); setName(''); setDescription('') }, 'Category added')}>Add category</Button>
      </div>
    </Modal>
  )
}
