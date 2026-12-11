import fs from 'node:fs'
import path from 'node:path'
import type { AppointmentRecord, DatabaseState, FlowerOrderRecord } from './types.ts'

const DEFAULT_DB_PATH = path.resolve(import.meta.dirname, '..', 'data', 'db.json')

const EMPTY_DB: DatabaseState = {
  appointments: [],
  flowerOrders: []
}

export function resolveDbPath(customPath?: string): string {
  return customPath ?? process.env.AGENT_DB_PATH ?? DEFAULT_DB_PATH
}

export function readDb(dbPath = resolveDbPath()): DatabaseState {
  if (!fs.existsSync(dbPath)) {
    return { appointments: [], flowerOrders: [] }
  }
  const raw = fs.readFileSync(dbPath, 'utf8').trim()
  if (!raw) {
    return { appointments: [], flowerOrders: [] }
  }
  const parsed = JSON.parse(raw) as Partial<DatabaseState>
  return {
    appointments: Array.isArray(parsed.appointments) ? parsed.appointments : [],
    flowerOrders: Array.isArray(parsed.flowerOrders) ? parsed.flowerOrders : []
  }
}

export function writeDb(state: DatabaseState, dbPath = resolveDbPath()): void {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  fs.writeFileSync(dbPath, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
}

export function resetDb(dbPath = resolveDbPath()): DatabaseState {
  const empty: DatabaseState = {
    appointments: [...EMPTY_DB.appointments],
    flowerOrders: [...EMPTY_DB.flowerOrders]
  }
  writeDb(empty, dbPath)
  return empty
}

export function addAppointment(
  input: Omit<AppointmentRecord, 'id' | 'status' | 'createdAt'>,
  dbPath = resolveDbPath()
): AppointmentRecord {
  const db = readDb(dbPath)
  const record: AppointmentRecord = {
    id: `APT-${String(db.appointments.length + 1).padStart(3, '0')}`,
    ...input,
    status: 'booked',
    createdAt: new Date().toISOString()
  }
  db.appointments.push(record)
  writeDb(db, dbPath)
  return record
}

export function cancelAppointmentById(appointmentId: string, dbPath = resolveDbPath()): AppointmentRecord | null {
  const db = readDb(dbPath)
  const match = db.appointments.find(a => a.id.toLowerCase() === appointmentId.trim().toLowerCase())
  if (!match) {
    return null
  }
  match.status = 'cancelled'
  writeDb(db, dbPath)
  return match
}

export function addFlowerOrder(
  input: Omit<FlowerOrderRecord, 'id' | 'status' | 'createdAt'>,
  dbPath = resolveDbPath()
): FlowerOrderRecord {
  const db = readDb(dbPath)
  const record: FlowerOrderRecord = {
    id: `FLR-${String(db.flowerOrders.length + 1).padStart(3, '0')}`,
    ...input,
    status: 'confirmed',
    createdAt: new Date().toISOString()
  }
  db.flowerOrders.push(record)
  writeDb(db, dbPath)
  return record
}
