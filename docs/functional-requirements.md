# Functional Requirements

## 1. Purpose and scope

The Booking Agent lets a person make, check and cancel bookings by typing in plain language in a terminal. One app serves two businesses:

| Business | What can be booked |
|---|---|
| **CarePlus Clinic** | A 30-minute appointment with a doctor |
| **Petal & Stem Flower Shop** | A flower order delivered on a chosen date and time slot |

**Out of scope:** online payment, user accounts and login, SMS or email notifications, staff or admin screens, and medical advice.

## 2. Actors

| Actor | Description |
|---|---|
| **User** | A patient or customer typing at the console. |
| **Booking Agent** | The AI assistant (Claude). It talks with the user and decides which business action to run. |
| **Booking system** | The Python code that holds the business data and rules and saves the bookings. |

## 3. Common requirements (both businesses)

| ID | Requirement |
|---|---|
| FR-C01 | At start-up the app asks the user to pick a business: `1` Clinic or `2` Flower shop. It repeats the question until it gets a valid choice. |
| FR-C02 | After the choice, the agent greets the user with a message specific to that business. |
| FR-C03 | The user types free text. The agent understands requests such as "tomorrow", "next Monday" or "something for an anniversary". |
| FR-C04 | The agent asks for missing details one short question at a time. |
| FR-C05 | The agent only offers doctors, slots, products, prices and IDs that come from the booking system. It never invents them. |
| FR-C06 | **Confirmation:** before a booking or cancellation is saved, the console shows every detail and asks `Proceed? [y/N]`. Only `y` or `yes` goes ahead. Any other answer cancels the action, and the agent is told the user declined. |
| FR-C07 | If the booking system rejects a request (slot taken, item out of stock, invalid date), the agent explains why and suggests another option. |
| FR-C08 | The agent remembers earlier messages for the whole session. |
| FR-C09 | The user ends the session with `exit`, `quit`, `bye`, Ctrl+C or end-of-input. |
| FR-C10 | Bookings are saved and are still there after the app restarts. |
| FR-C11 | Replies are short, friendly plain text with no markdown. |
| FR-C12 | Running with `--verbose` also prints each action the agent takes and its result. This is for developers and demos. |
| FR-C13 | Existing bookings are looked up by phone number. |

## 4. Clinic appointments

### 4.1 Features

| ID | Feature |
|---|---|
| FR-CL01 | List the doctors with their specialty and consultation fee. |
| FR-CL02 | Suggest a specialty from the symptoms the patient describes. If unsure, suggest the General Physician. |
| FR-CL03 | Show a doctor's free slots on a given date. |
| FR-CL04 | Book an appointment. Required details: doctor, date, time, patient name, phone and reason for visit. |
| FR-CL05 | After booking, tell the patient the appointment ID, doctor, date, time and fee. |
| FR-CL06 | Find a patient's active appointments by phone number. |
| FR-CL07 | Cancel an appointment by its ID. |
| FR-CL08 | Do not diagnose or give medical advice. |
| FR-CL09 | If the patient describes an emergency (chest pain, difficulty breathing, heavy bleeding and similar), tell them to call 112 or go to the nearest emergency room straight away. |

### 4.2 Business rules

| ID | Rule |
|---|---|
| BR-CL01 | Open Monday to Saturday, 09:00 to 17:00. Closed on Sundays. |
| BR-CL02 | Lunch break from 13:00 to 14:00. No slots in that hour. |
| BR-CL03 | Slots are 30 minutes long, which gives 14 slots per doctor per day. |
| BR-CL04 | Appointments can be booked from today up to 30 days ahead. Past dates are rejected. |
| BR-CL05 | For today, slots that have already started are not offered. |
| BR-CL06 | A slot can hold only one active appointment per doctor. The slot is checked again at the moment of booking. |
| BR-CL07 | Only appointments with status `booked` can be found or cancelled. Cancelling sets the status to `cancelled` and frees the slot. |
| BR-CL08 | Appointment IDs look like `APT1001`, `APT1002` and so on. |

### 4.3 Doctors

| ID | Doctor | Specialty | Fee (INR) |
|---|---|---|---|
| D1 | Dr. Asha Rao | General Physician | 500 |
| D2 | Dr. Vikram Mehta | Dermatologist | 800 |
| D3 | Dr. Neha Kulkarni | Pediatrician | 600 |
| D4 | Dr. Sameer Joshi | Orthopedic | 900 |

## 5. Flower shop orders

### 5.1 Features

| ID | Feature |
|---|---|
| FR-FS01 | List the products with their price and how many are left in stock. |
| FR-FS02 | Recommend flowers for an occasion (birthday, anniversary, get well, sympathy), choosing only from the catalogue. |
| FR-FS03 | Show the open delivery slots for a date. |
| FR-FS04 | Place an order. Required details: items and quantities, customer name, phone, delivery address, delivery date, slot, and a gift-card message (which may be empty). |
| FR-FS05 | Before placing the order, summarise it with the total. After placing it, give the order ID, delivery date and slot, and the amount to pay. |
| FR-FS06 | Find a customer's active orders by phone number. |
| FR-FS07 | Cancel an order by its ID. |

### 5.2 Business rules

| ID | Rule |
|---|---|
| BR-FS01 | Delivery runs every day in three slots: morning (09:00-12:00), afternoon (12:00-16:00) and evening (16:00-20:00). |
| BR-FS02 | Same-day delivery needs at least 2 hours' notice. A slot is offered only if it starts 2 hours or more from now. |
| BR-FS03 | Orders can be scheduled from today up to 14 days ahead. |
| BR-FS04 | Stock left = starting stock minus the quantities in active orders. An order cannot ask for more than is left. Cancelling an order returns its stock. |
| BR-FS05 | Each item's quantity must be at least 1. |
| BR-FS06 | The delivery fee is INR 99. Delivery is free when the subtotal is INR 1,500 or more. |
| BR-FS07 | Payment is cash or UPI on delivery. No payment is taken in the app. |
| BR-FS08 | Order IDs look like `ORD1001`, `ORD1002` and so on. |
| BR-FS09 | Only orders with status `placed` can be found or cancelled. Cancelling sets the status to `cancelled`. |

### 5.3 Catalogue

| ID | Product | Price (INR) | Starting stock |
|---|---|---|---|
| P1 | Red Rose Bouquet (12 roses) | 899 | 15 |
| P2 | Pink Tulip Bunch (10 tulips) | 699 | 8 |
| P3 | White Lily Arrangement | 1199 | 5 |
| P4 | Purple Orchid in Ceramic Pot | 1499 | 4 |
| P5 | Seasonal Mixed Flowers | 799 | 20 |
| P6 | Sunflower Bunch (6 stems) | 599 | 10 |

## 6. Messages to the user in special situations

| Situation | What the user sees |
|---|---|
| The agent needs more than 10 actions for one message | "Sorry, that took too many steps. Could you rephrase what you need?" |
| The AI declines the request | "Sorry, I can't help with that request." |
| The reply hits the length limit | The partial reply, followed by `[reply was cut off]`. |
| The API is busy (rate limit) | "I'm a bit busy right now, please try again in a moment." The session continues. |
| Missing or invalid credentials | An error naming `ant auth login` or `ANTHROPIC_API_KEY`. The app exits. |
| No network, or another API error | An error message. The app exits. |
