"""Fictional sample doctors loaded into an empty database.

To change them: edit this list and delete appointments.db; it is recreated on the next run.
"""

import sqlite3

# name, specialization, hospital, fee, [(weekday 0=Mon, start, end), ...]
SAMPLE_DOCTORS = [
    ("Dr. Asha Mehta", "Cardiologist", "City Heart Centre", 800,
     [(0, "09:00", "13:00"), (2, "09:00", "13:00"), (4, "14:00", "18:00")]),
    ("Dr. Rohan Verma", "Cardiologist", "Apollo Clinic", 1000,
     [(1, "10:00", "16:00"), (3, "10:00", "16:00")]),
    ("Dr. Neha Kapoor", "Dermatologist", "SkinCare Hospital", 600,
     [(0, "10:00", "17:00"), (1, "10:00", "17:00"), (5, "09:00", "12:00")]),
    ("Dr. Vikram Singh", "Orthopedic", "Bone & Joint Clinic", 700,
     [(2, "11:00", "18:00"), (4, "11:00", "18:00")]),
    ("Dr. Priya Nair", "Pediatrician", "Rainbow Children's Hospital", 500,
     [(0, "09:00", "15:00"), (1, "09:00", "15:00"), (2, "09:00", "15:00"),
      (3, "09:00", "15:00"), (4, "09:00", "15:00")]),
    ("Dr. Arjun Rao", "General Physician", "Community Health Centre", 300,
     [(0, "08:00", "20:00"), (1, "08:00", "20:00"), (2, "08:00", "20:00"),
      (3, "08:00", "20:00"), (4, "08:00", "20:00"), (5, "08:00", "14:00")]),
    ("Dr. Sara Thomas", "Neurologist", "NeuroCare Institute", 1200,
     [(1, "14:00", "18:00"), (3, "14:00", "18:00")]),
    ("Dr. Karan Malhotra", "ENT", "Ear Nose Throat Clinic", 550,
     [(0, "16:00", "20:00"), (2, "16:00", "20:00"), (4, "16:00", "20:00")]),
]


def seed_sample_doctors(conn: sqlite3.Connection) -> None:
    with conn:
        for name, specialization, hospital, fee, hours in SAMPLE_DOCTORS:
            cur = conn.execute(
                "INSERT INTO doctors (name, specialization, hospital, fee) VALUES (?, ?, ?, ?)",
                (name, specialization, hospital, fee),
            )
            conn.executemany(
                "INSERT INTO schedules (doctor_id, weekday, start_time, end_time) VALUES (?, ?, ?, ?)",
                [(cur.lastrowid, weekday, start, end) for weekday, start, end in hours],
            )
