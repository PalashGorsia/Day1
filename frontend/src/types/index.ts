export type RoleName = 'ADMIN' | 'STAFF' | 'CUSTOMER'
export type AgentType = 'CLINIC' | 'FLORIST'

export interface User {
  id: number
  email: string
  fullName: string
  phone?: string
  roles: RoleName[]
  enabled: boolean
  createdAt: string
}

export interface AuthResponse {
  token: string
  tokenType: string
  expiresIn: number
  user: User
}

export interface Page<T> {
  content: T[]
  page: number
  size: number
  totalElements: number
  totalPages: number
}

export interface ApiError {
  status: number
  code: string
  message: string
  fieldErrors?: Record<string, string>
}

// ---------- Agents & chat ----------
export interface AgentInfo {
  type: AgentType
  name: string
  description: string
  welcomeMessage: string
  suggestedPrompts: string[]
  aiConfigured: boolean
  tools: string[]
}

export interface UiBlock {
  type: string
  data: any
}

export interface ChatMessage {
  id: number | string
  role: 'user' | 'assistant'
  content?: string | null
  uiBlocks?: UiBlock[] | null
  createdAt?: string
  failed?: boolean
}

export interface ChatResponse {
  conversationId: number
  agentType: AgentType
  title: string
  reply: ChatMessage
}

export interface Conversation {
  id: number
  agentType: AgentType
  title: string
  createdAt: string
  updatedAt: string
}

export interface ConversationDetail {
  conversation: Conversation
  messages: ChatMessage[]
}

// ---------- Clinic ----------
export interface Availability {
  id?: number
  dayOfWeek: number
  dayName?: string
  startTime: string
  endTime: string
  slotMinutes: number
}

export interface Doctor {
  id: number
  fullName: string
  specialization: string
  experienceYears: number
  consultationFee: number
  bio?: string
  email?: string
  phone?: string
  active: boolean
  availability: Availability[]
}

export interface Slot {
  start: string
  end: string
}

export interface AvailableSlots {
  doctorId: number
  doctorName: string
  date: string
  dayOfWeek: string
  worksThatDay: boolean
  slots: Slot[]
}

export type AppointmentStatus = 'BOOKED' | 'RESCHEDULED' | 'CANCELLED' | 'COMPLETED'

export interface Appointment {
  id: number
  appointmentCode: string
  status: AppointmentStatus
  doctorId: number
  doctorName: string
  specialization: string
  consultationFee: number
  date: string
  startTime: string
  endTime: string
  patientName: string
  patientPhone: string
  patientEmail?: string
  reason?: string
  createdAt: string
  updatedAt: string
}

export interface ClinicStats {
  doctors: number
  activeAppointments: number
  appointmentsToday: number
}

// ---------- Florist ----------
export interface Category {
  id: number
  name: string
  slug: string
  description?: string
}

export interface Product {
  id: number
  name: string
  description?: string
  categoryId: number
  categoryName: string
  price: number
  imageUrl?: string
  bouquet: boolean
  bouquetDetails?: string
  occasions: string[]
  stock: number
  reorderLevel: number
  inStock: boolean
  active: boolean
}

export interface QuoteLine {
  productId: number
  productName: string
  imageUrl?: string
  unitPrice: number
  quantity: number
  lineTotal: number
  stockAvailable: number
  available: boolean
}

export interface Quote {
  lines: QuoteLine[]
  subtotal: number
  deliveryFee: number
  total: number
  currency: string
  freeDeliveryThreshold: number
  allAvailable: boolean
  issues: string[]
}

export type OrderStatus = 'PENDING' | 'CONFIRMED' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED'
export type DeliverySlot = 'MORNING' | 'AFTERNOON' | 'EVENING'

export interface OrderItem {
  productId: number
  productName: string
  unitPrice: number
  quantity: number
  lineTotal: number
}

export interface Address {
  recipientName: string
  recipientPhone: string
  line1: string
  line2?: string
  city: string
  state?: string
  postalCode: string
  country: string
  instructions?: string
}

export interface Order {
  id: number
  orderCode: string
  status: OrderStatus
  customerName: string
  customerPhone: string
  customerEmail?: string
  deliveryAddress: Address
  deliveryDate: string
  deliverySlot: DeliverySlot
  deliveryWindow: string
  giftMessage?: string
  items: OrderItem[]
  subtotal: number
  deliveryFee: number
  total: number
  currency: string
  cancellable: boolean
  createdAt: string
  cancelledAt?: string
}

export interface OrderSummary {
  id: number
  orderCode: string
  status: OrderStatus
  customerName: string
  recipientName: string
  city: string
  deliveryDate: string
  deliverySlot: DeliverySlot
  total: number
  currency: string
  createdAt: string
}

export interface FloristStats {
  products: number
  lowStockProducts: number
  openOrders: number
  ordersLast24h: number
}
