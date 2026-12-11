import { addAppointment, addFlowerOrder, cancelAppointmentById, readDb } from './db.ts'
import type { ToolDefinition } from './types.ts'

const CLINIC_SLOTS = ['09:30', '11:00', '14:30', '16:00']

export const AGENT_TOOLS: ToolDefinition[] = [
  {
    name: 'get_clinic_slots',
    description:
      'Check available clinical appointment time slots for a specific date and optional service (e.g. cleaning, checkup, consultation).',
    parameters: {
      type: 'object',
      properties: {
        date: {
          type: 'string',
          description: 'Appointment date in YYYY-MM-DD format (e.g. 2026-12-12)'
        },
        service: {
          type: 'string',
          description: 'Optional clinical service name such as cleaning, dental checkup, or consultation'
        }
      },
      required: ['date']
    }
  },
  {
    name: 'book_clinic_appointment',
    description:
      'Book a clinical appointment for a patient and save it to the database. Only call this after collecting patientName, service, date, and time.',
    parameters: {
      type: 'object',
      properties: {
        patientName: {
          type: 'string',
          description: 'Full name of the patient'
        },
        service: {
          type: 'string',
          description: 'Clinical service (e.g. teeth cleaning, general checkup, dental consultation)'
        },
        date: {
          type: 'string',
          description: 'Appointment date (e.g. 2026-12-12)'
        },
        time: {
          type: 'string',
          description: 'Preferred slot time (e.g. 09:30, 11:00, 14:30, 16:00)'
        },
        phone: {
          type: 'string',
          description: 'Optional patient phone number'
        }
      },
      required: ['patientName', 'service', 'date', 'time']
    }
  },
  {
    name: 'list_clinic_appointments',
    description: 'List saved clinical appointments from the database, optionally filtered by patient name.',
    parameters: {
      type: 'object',
      properties: {
        patientName: {
          type: 'string',
          description: 'Optional patient name filter'
        }
      },
      required: []
    }
  },
  {
    name: 'cancel_clinic_appointment',
    description: 'Cancel an existing clinical appointment using its appointment ID (e.g. APT-001).',
    parameters: {
      type: 'object',
      properties: {
        appointmentId: {
          type: 'string',
          description: 'Appointment ID to cancel (e.g. APT-001)'
        }
      },
      required: ['appointmentId']
    }
  },
  {
    name: 'order_flowers',
    description:
      'Place a florist order for flowers and save it to the database. Only call after collecting flowerType, recipientName, and deliveryAddress.',
    parameters: {
      type: 'object',
      properties: {
        flowerType: {
          type: 'string',
          description: 'Type of flowers or bouquet (e.g. red roses, lilies, mixed bouquet)'
        },
        recipientName: {
          type: 'string',
          description: 'Name of the person receiving the flowers'
        },
        deliveryAddress: {
          type: 'string',
          description: 'Delivery street address'
        },
        occasion: {
          type: 'string',
          description: 'Optional occasion such as birthday, anniversary, get well soon'
        }
      },
      required: ['flowerType', 'recipientName', 'deliveryAddress']
    }
  },
  {
    name: 'list_flower_orders',
    description: 'List all confirmed florist orders stored in the database.',
    parameters: {
      type: 'object',
      properties: {},
      required: []
    }
  }
]

function asRequiredString(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Missing required argument: ${key}`)
  }
  return value.trim()
}

function asOptionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key]
  if (typeof value !== 'string' || !value.trim()) {
    return undefined
  }
  return value.trim()
}

export function executeTool(name: string, args: Record<string, unknown>, dbPath?: string): unknown {
  switch (name) {
    case 'get_clinic_slots': {
      const date = asRequiredString(args, 'date')
      const service = asOptionalString(args, 'service') ?? 'general'
      const db = readDb(dbPath)
      const bookedTimes = new Set(
        db.appointments.filter(a => a.status === 'booked' && a.date === date).map(a => a.time)
      )
      const availableSlots = CLINIC_SLOTS.filter(slot => !bookedTimes.has(slot))
      return {
        date,
        service,
        availableSlots,
        bookedCount: bookedTimes.size
      }
    }

    case 'book_clinic_appointment': {
      const patientName = asRequiredString(args, 'patientName')
      const service = asRequiredString(args, 'service')
      const date = asRequiredString(args, 'date')
      const time = asRequiredString(args, 'time')
      const phone = asOptionalString(args, 'phone')

      const db = readDb(dbPath)
      const conflict = db.appointments.find(a => a.status === 'booked' && a.date === date && a.time === time)
      if (conflict) {
        return {
          success: false,
          error: `Slot ${time} on ${date} is already booked for ${conflict.patientName}.`,
          availableSlots: CLINIC_SLOTS.filter(
            slot => !db.appointments.some(a => a.status === 'booked' && a.date === date && a.time === slot)
          )
        }
      }

      const record = addAppointment({ patientName, service, date, time, phone }, dbPath)
      return {
        success: true,
        appointment: record
      }
    }

    case 'list_clinic_appointments': {
      const patientName = asOptionalString(args, 'patientName')?.toLowerCase()
      const db = readDb(dbPath)
      const appointments = patientName
        ? db.appointments.filter(a => a.patientName.toLowerCase().includes(patientName))
        : db.appointments
      return {
        total: appointments.length,
        appointments
      }
    }

    case 'cancel_clinic_appointment': {
      const appointmentId = asRequiredString(args, 'appointmentId')
      const updated = cancelAppointmentById(appointmentId, dbPath)
      if (!updated) {
        return {
          success: false,
          error: `No appointment found with ID ${appointmentId}`
        }
      }
      return {
        success: true,
        appointment: updated
      }
    }

    case 'order_flowers': {
      const flowerType = asRequiredString(args, 'flowerType')
      const recipientName = asRequiredString(args, 'recipientName')
      const deliveryAddress = asRequiredString(args, 'deliveryAddress')
      const occasion = asOptionalString(args, 'occasion')

      const order = addFlowerOrder({ flowerType, recipientName, deliveryAddress, occasion }, dbPath)
      return {
        success: true,
        order
      }
    }

    case 'list_flower_orders': {
      const db = readDb(dbPath)
      return {
        total: db.flowerOrders.length,
        flowerOrders: db.flowerOrders
      }
    }

    default:
      return {
        success: false,
        error: `Unknown tool: ${name}`
      }
  }
}
