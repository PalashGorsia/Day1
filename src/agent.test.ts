import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { InteractiveAgent } from './agent.ts'
import { readDb, resetDb } from './db.ts'

describe('InteractiveAgent multi-tool workflows', () => {
  let tmpDir: string
  let dbPath: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-training-agent-'))
    dbPath = path.join(tmpDir, 'db.json')
    resetDb(dbPath)
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('asks follow-up questions then books a clinical appointment into DB', async () => {
    const agent = new InteractiveAgent({ dbPath, provider: 'simulator' })

    const first = await agent.chat('I want to book a teeth cleaning')
    assert.equal(first.toolLogs.length, 0)
    assert.match(first.reply, /full name/i)

    const second = await agent.chat('Amit Kumar, 2026-12-12 at 11:00')
    assert.equal(second.toolLogs.length, 1)
    assert.equal(second.toolLogs[0].toolName, 'book_clinic_appointment')

    const db = readDb(dbPath)
    assert.equal(db.appointments.length, 1)
    assert.equal(db.appointments[0].id, 'APT-001')
    assert.equal(db.appointments[0].patientName, 'Amit Kumar')
    assert.equal(db.appointments[0].service, 'teeth cleaning')
    assert.equal(db.appointments[0].date, '2026-12-12')
    assert.equal(db.appointments[0].time, '11:00')
  })

  it('prevents double booking the same clinic slot and reflects availability', async () => {
    const agent = new InteractiveAgent({ dbPath, provider: 'simulator' })

    await agent.chat('Book teeth cleaning for Amit Kumar on 2026-12-12 at 11:00')
    const conflict = await agent.chat('Book checkup for Neha Sharma on 2026-12-12 at 11:00')

    assert.equal(conflict.toolLogs[0].toolName, 'book_clinic_appointment')
    assert.match(conflict.reply, /already booked/i)

    const slotsTurn = await agent.chat('Check available clinic slots for 2026-12-12')
    assert.equal(slotsTurn.toolLogs[0].toolName, 'get_clinic_slots')
    assert.doesNotMatch(slotsTurn.reply, /11:00/)
    assert.match(slotsTurn.reply, /09:30/)
  })

  it('routes florist intent to order_flowers tool and saves separate DB record', async () => {
    const agent = new InteractiveAgent({ dbPath, provider: 'simulator' })

    const res = await agent.chat('Order red roses for Priya at 42 Park Street')
    assert.equal(res.toolLogs.length, 1)
    assert.equal(res.toolLogs[0].toolName, 'order_flowers')

    const db = readDb(dbPath)
    assert.equal(db.flowerOrders.length, 1)
    assert.equal(db.flowerOrders[0].flowerType, 'red roses')
    assert.equal(db.flowerOrders[0].recipientName, 'Priya')
    assert.equal(db.flowerOrders[0].deliveryAddress, '42 Park Street')
  })

  it('cancels an existing appointment by ID', async () => {
    const agent = new InteractiveAgent({ dbPath, provider: 'simulator' })

    await agent.chat('Book teeth cleaning for Amit Kumar on 2026-12-12 at 09:30')
    const cancelRes = await agent.chat('Cancel appointment APT-001')

    assert.equal(cancelRes.toolLogs[0].toolName, 'cancel_clinic_appointment')
    assert.match(cancelRes.reply, /Cancelled appointment APT-001/i)

    const db = readDb(dbPath)
    assert.equal(db.appointments[0].status, 'cancelled')
  })
})
