import { api } from './api'
import type { Category, FloristStats, Order, OrderStatus, OrderSummary, Page, Product } from '../types'

export interface ProductInput {
  categoryId: number
  name: string
  description?: string
  price: number
  imageUrl?: string
  bouquet?: boolean
  bouquetDetails?: string
  active?: boolean
  occasions?: string[]
  stock?: number
  reorderLevel?: number
}

export const floristService = {
  categories: () => api.get<Category[]>('/api/florist/categories').then((r) => r.data),
  createCategory: (name: string, description?: string) =>
    api.post<Category>('/api/florist/categories', { name, description }).then((r) => r.data),
  updateCategory: (id: number, name: string, description?: string) =>
    api.put<Category>(`/api/florist/categories/${id}`, { name, description }).then((r) => r.data),
  deleteCategory: (id: number) => api.delete(`/api/florist/categories/${id}`),

  products: (params: { category?: string; q?: string; occasion?: string; maxPrice?: number; activeOnly?: boolean } = {}) =>
    api.get<Product[]>('/api/florist/products', { params }).then((r) => r.data),
  product: (id: number) => api.get<Product>(`/api/florist/products/${id}`).then((r) => r.data),
  createProduct: (p: ProductInput) => api.post<Product>('/api/florist/products', p).then((r) => r.data),
  updateProduct: (id: number, p: ProductInput) => api.put<Product>(`/api/florist/products/${id}`, p).then((r) => r.data),
  updateStock: (id: number, quantityAvailable: number, reorderLevel?: number) =>
    api.put<Product>(`/api/florist/products/${id}/stock`, { quantityAvailable, reorderLevel }).then((r) => r.data),
  uploadImage: (id: number, file: File) => {
    const form = new FormData()
    form.append('file', file)
    return api.post<Product>(`/api/florist/products/${id}/image`, form).then((r) => r.data)
  },
  deleteProduct: (id: number) =>
    api.delete<{ deleted: boolean; deactivated: boolean; message: string }>(`/api/florist/products/${id}`).then((r) => r.data),

  orders: (params: { status?: OrderStatus | ''; deliveryDate?: string; page?: number; size?: number }) =>
    api
      .get<Page<OrderSummary>>('/api/florist/orders', { params: { ...params, status: params.status || undefined } })
      .then((r) => r.data),
  order: (code: string) => api.get<Order>(`/api/florist/orders/${code}`).then((r) => r.data),
  cancelOrder: (code: string) => api.post<Order>(`/api/florist/orders/${code}/cancel`).then((r) => r.data),
  setOrderStatus: (code: string, status: OrderStatus) =>
    api.patch<Order>(`/api/florist/orders/${code}/status`, { status }).then((r) => r.data),
  stats: () => api.get<FloristStats>('/api/florist/orders/stats').then((r) => r.data),
}
