"""Creates the sample CSV database in data/. Dates are relative to today, so the
data always looks current.  Run:  python generate_data.py   (overwrites data/)"""
import csv
import random
from datetime import timedelta

from config import DATA_DIR, now
from intelligence import slots_for, time_of_day

random.seed(42)
NOW = now()
TODAY = NOW.date()


def save(name, rows):
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with open(DATA_DIR / f"{name}.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    print(f"  {name}.csv: {len(rows)} rows")


# ----------------------------------------------------------------------------- clinic
DOCTORS = [
    ("D01", "Dr. Anjali Mehta", "General Physician", "Mon;Tue;Wed;Thu;Fri;Sat", "09:00", "13:00", 15, 500, "English;Hindi", 4.7),
    ("D02", "Dr. Rajesh Iyer", "Cardiology", "Mon;Wed;Fri", "10:00", "16:00", 30, 1200, "English;Tamil", 4.8),
    ("D03", "Dr. Sneha Kapoor", "Dermatology", "Mon;Tue;Thu;Sat", "11:00", "18:00", 20, 900, "English;Hindi", 4.6),
    ("D04", "Dr. Vikram Rao", "Orthopedics", "Mon;Tue;Thu;Fri", "09:00", "14:00", 30, 1000, "English;Kannada;Telugu", 4.5),
    ("D05", "Dr. Priya Nair", "Pediatrics", "Mon;Tue;Wed;Thu;Fri;Sat", "09:00", "15:00", 20, 700, "English;Malayalam", 4.9),
    ("D06", "Dr. Arjun Singh", "ENT", "Wed;Thu;Fri;Sat", "14:00", "19:00", 20, 800, "English;Hindi;Punjabi", 4.4),
    ("D07", "Dr. Kavita Joshi", "Gynecology", "Mon;Tue;Wed;Fri", "10:00", "17:00", 30, 1100, "English;Marathi;Hindi", 4.8),
    ("D08", "Dr. Sameer Khan", "General Physician", "Mon;Tue;Wed;Thu;Fri", "15:00", "20:00", 15, 500, "English;Hindi;Urdu", 4.6),
]
doctors = [dict(zip(["doctor_id", "name", "specialty", "working_days", "start_time", "end_time",
                     "slot_minutes", "fee", "languages", "rating"], d)) for d in DOCTORS]

SYMPTOMS = [  # keyword, specialty, emergency
    ("chest pain", "Emergency", "yes"), ("difficulty breathing", "Emergency", "yes"),
    ("shortness of breath", "Emergency", "yes"), ("can't breathe", "Emergency", "yes"),
    ("cannot breathe", "Emergency", "yes"), ("unconscious", "Emergency", "yes"),
    ("fainted", "Emergency", "yes"), ("severe bleeding", "Emergency", "yes"),
    ("stroke", "Emergency", "yes"), ("slurred speech", "Emergency", "yes"),
    ("seizure", "Emergency", "yes"), ("suicidal", "Emergency", "yes"),
    ("overdose", "Emergency", "yes"), ("poisoning", "Emergency", "yes"),
    ("severe allergic", "Emergency", "yes"),
    ("fever", "General Physician", "no"), ("cold", "General Physician", "no"),
    ("cough", "General Physician", "no"), ("headache", "General Physician", "no"),
    ("body ache", "General Physician", "no"), ("fatigue", "General Physician", "no"),
    ("diabetes", "General Physician", "no"), ("sugar", "General Physician", "no"),
    ("blood pressure", "General Physician", "no"), ("check-up", "General Physician", "no"),
    ("checkup", "General Physician", "no"), ("health check", "General Physician", "no"),
    ("stomach", "General Physician", "no"), ("vomiting", "General Physician", "no"),
    ("diarrhea", "General Physician", "no"),
    ("palpitation", "Cardiology", "no"), ("cholesterol", "Cardiology", "no"),
    ("heart", "Cardiology", "no"), ("ecg", "Cardiology", "no"),
    ("rash", "Dermatology", "no"), ("acne", "Dermatology", "no"), ("itch", "Dermatology", "no"),
    ("hair fall", "Dermatology", "no"), ("eczema", "Dermatology", "no"), ("skin", "Dermatology", "no"),
    ("knee", "Orthopedics", "no"), ("back pain", "Orthopedics", "no"), ("fracture", "Orthopedics", "no"),
    ("joint", "Orthopedics", "no"), ("sprain", "Orthopedics", "no"), ("shoulder", "Orthopedics", "no"),
    ("child", "Pediatrics", "no"), ("baby", "Pediatrics", "no"), ("vaccination", "Pediatrics", "no"),
    ("ear pain", "ENT", "no"), ("earache", "ENT", "no"), ("sore throat", "ENT", "no"), ("sinus", "ENT", "no"),
    ("hearing", "ENT", "no"), ("tonsil", "ENT", "no"),
    ("period", "Gynecology", "no"), ("pregnan", "Gynecology", "no"), ("pcos", "Gynecology", "no"),
    ("menstrual", "Gynecology", "no"),
]
REASONS = {
    "General Physician": ["Fever and cold", "Routine check-up", "Diabetes follow-up", "Headache", "BP review"],
    "Cardiology": ["Palpitations", "Cholesterol review", "ECG follow-up"],
    "Dermatology": ["Skin rash", "Acne treatment", "Hair fall"],
    "Orthopedics": ["Knee pain", "Back pain", "Shoulder stiffness"],
    "Pediatrics": ["Vaccination", "Child fever", "Growth check"],
    "ENT": ["Ear pain", "Sinus", "Sore throat"],
    "Gynecology": ["Routine check-up", "PCOS follow-up", "Pregnancy consultation"],
}

FIRST = ["Priya", "Rahul", "Sneha", "Arjun", "Kavya", "Rohan", "Ananya", "Vikram", "Meera", "Karan",
         "Isha", "Aditya", "Pooja", "Nikhil", "Divya", "Siddharth", "Neha", "Manish", "Ritu", "Suresh",
         "Lakshmi", "Farhan", "Zoya", "Gurpreet", "Deepak", "Swati", "Varun", "Aisha", "Tanvi", "Kabir"]
LAST = ["Verma", "Iyer", "Reddy", "Nair", "Gupta", "Singh", "Patel", "Khan", "Das", "Menon",
        "Joshi", "Rao", "Kulkarni", "Banerjee", "Chopra", "Hegde"]
names = random.sample([f"{f} {l}" for f in FIRST for l in LAST], 60)

patients = [{"patient_id": "P001", "name": "Amit Sharma", "phone": "9876500001",
             "email": "amit.sharma@example.com", "dob": "1990-05-14", "preferred_doctor": "D01",
             "preferred_time": "evening", "notes": "", "created_at": (NOW - timedelta(days=400)).isoformat()}]
for i, n in enumerate(names[:29], start=2):
    child = i % 7 == 0
    age = random.randint(2, 12) if child else random.randint(18, 75)
    dob = TODAY - timedelta(days=age * 365 + random.randint(0, 364))
    patients.append({
        "patient_id": f"P{i:03d}", "name": n, "phone": f"98765{i:05d}",
        "email": f"{n.lower().replace(' ', '.')}@example.com", "dob": dob.isoformat(),
        "preferred_doctor": "D05" if child else random.choice(["", "", "D01", "D03", "D04", "D08"]),
        "preferred_time": random.choice(["", "morning", "afternoon", "evening"]),
        "notes": random.choice(["", "", "", "Allergic to penicillin", "Diabetic", "Hypertension", "Asthma"]),
        "created_at": (NOW - timedelta(days=random.randint(30, 900))).isoformat()})


def age(p):
    return (TODAY - __import__("datetime").date.fromisoformat(p["dob"])).days // 365


appts, taken = [], set()
# fixed history for the demo patient P001 (personalization)
fixed = [("P001", "D01", -45, "Fever and cold", "completed"), ("P001", "D01", -12, "Routine check-up", "completed")]
for pid, did, offset, reason, status in fixed:
    doc = next(d for d in doctors if d["doctor_id"] == did)
    day = TODAY + timedelta(days=offset)
    while not slots_for(doc, day):
        day -= timedelta(days=1)
    t = slots_for(doc, day)[-2]
    taken.add((did, day, t))
    appts.append([day, t, pid, did, reason, status])

while len(appts) < 40:
    p = random.choice(patients[1:])
    doc = next(d for d in doctors if d["doctor_id"] == "D05") if age(p) < 14 else random.choice(doctors)
    day = TODAY + timedelta(days=random.randint(-20, 10))
    slots = slots_for(doc, day)
    if not slots:
        continue
    t = random.choice(slots)
    if (doc["doctor_id"], day, t) in taken:
        continue
    taken.add((doc["doctor_id"], day, t))
    past = f"{day}T{t}" < NOW.strftime("%Y-%m-%dT%H:%M")
    status = (random.choices(["completed", "cancelled", "no_show"], [8, 1, 1])[0] if past
              else random.choices(["booked", "cancelled"], [9, 1])[0])
    appts.append([day, t, p["patient_id"], doc["doctor_id"], random.choice(REASONS[doc["specialty"]]), status])

appts.sort()
appointments = [{"appointment_id": f"A{i:04d}", "patient_id": pid, "doctor_id": did,
                 "date": day.isoformat(), "time": t, "reason": reason, "status": status,
                 "created_at": (NOW - timedelta(days=max(1, (TODAY - day).days + random.randint(1, 10)))).isoformat()}
                for i, (day, t, pid, did, reason, status) in enumerate(appts, start=1)]

# ----------------------------------------------------------------------------- florist
FLOWERS = [  # id, name, color, price/stem, stock, occasion tags
    ("F01", "Red Rose", "red", 40, 120, "love;anniversary;valentine"),
    ("F02", "White Rose", "white", 40, 80, "wedding;sympathy;anniversary"),
    ("F03", "Pink Rose", "pink", 40, 60, "birthday;thank_you;love"),
    ("F04", "Yellow Rose", "yellow", 35, 50, "friendship;birthday;get_well"),
    ("F05", "Sunflower", "yellow", 60, 30, "birthday;get_well;congratulations"),
    ("F06", "White Lily", "white", 90, 25, "sympathy;wedding;anniversary"),
    ("F07", "Pink Lily", "pink", 90, 18, "birthday;mothers_day"),
    ("F08", "Purple Orchid", "purple", 150, 6, "luxury;anniversary;congratulations"),
    ("F09", "White Orchid", "white", 160, 4, "luxury;wedding;sympathy"),
    ("F10", "Red Tulip", "red", 80, 0, "love;anniversary"),
    ("F11", "Baby's Breath", "white", 15, 200, "filler"),
    ("F12", "Pink Peony", "pink", 180, 0, "wedding;love"),
    ("F13", "Red Carnation", "red", 25, 100, "mothers_day;love"),
    ("F14", "Pink Carnation", "pink", 25, 90, "mothers_day;thank_you"),
    ("F15", "Blue Hydrangea", "blue", 120, 12, "wedding;congratulations"),
    ("F16", "White Chrysanthemum", "white", 30, 70, "sympathy;get_well"),
    ("F17", "Yellow Marigold", "yellow", 10, 300, "festival;pooja"),
    ("F18", "Orange Gerbera", "orange", 30, 80, "birthday;congratulations;get_well"),
    ("F19", "Purple Lavender", "purple", 50, 40, "thank_you;relax"),
    ("F20", "Eucalyptus", "green", 20, 150, "filler"),
]
flowers = [dict(zip(["flower_id", "name", "color", "price_per_stem", "stock", "occasion_tags"], f)) for f in FLOWERS]

BOUQUETS = [  # id, name, recipe, price, occasions, colors, prep hours, description
    ("B01", "Classic Red Romance", "F01:12;F11:5", 899, "anniversary;love;valentine", "red", 2,
     "A dozen red roses with baby's breath"),
    ("B02", "Sunshine Birthday", "F05:3;F04:6;F18:4", 799, "birthday;congratulations;get_well", "yellow;orange", 2,
     "Sunflowers, yellow roses and orange gerberas"),
    ("B03", "Pure Elegance", "F02:10;F06:3;F20:4", 1199, "wedding;anniversary;sympathy", "white", 3,
     "White roses and lilies with eucalyptus"),
    ("B04", "Pink Delight", "F03:10;F07:2;F11:4", 999, "birthday;mothers_day;thank_you", "pink", 2,
     "Pink roses and pink lilies"),
    ("B05", "Royal Orchid Box", "F08:4;F20:3", 1899, "luxury;anniversary;congratulations", "purple", 4,
     "Purple orchids in a keepsake box"),
    ("B06", "Mom's Love", "F13:8;F14:8;F11:3", 699, "mothers_day;thank_you;birthday", "red;pink", 1,
     "Red and pink carnations"),
    ("B07", "Peony Dream", "F12:6;F03:6", 2199, "wedding;love;anniversary", "pink", 3,
     "Lush pink peonies with pink roses"),
    ("B08", "Get Well Soon", "F16:8;F04:4;F20:3", 649, "get_well;sympathy", "white;yellow", 1,
     "Chrysanthemums and yellow roses"),
    ("B09", "Festive Marigold Garland", "F17:40", 499, "festival;pooja", "yellow", 2,
     "Hand-strung marigold garland"),
    ("B10", "Grand Celebration", "F01:10;F05:3;F15:2;F18:5", 1599, "congratulations;birthday;anniversary",
     "red;yellow;blue", 3, "Big mixed arrangement of roses, sunflowers, hydrangeas and gerberas"),
]
bouquets = [dict(zip(["bouquet_id", "name", "flowers_used", "price", "occasions", "colors",
                      "prep_hours", "description"], b)) for b in BOUQUETS]

ZONES = [("560001", "MG Road", 49, "yes"), ("560025", "Richmond Town", 49, "yes"),
         ("560034", "Koramangala", 69, "yes"), ("560038", "Indiranagar", 69, "yes"),
         ("560041", "Jayanagar", 79, "yes"), ("560004", "Basavanagudi", 79, "yes"),
         ("560003", "Malleshwaram", 79, "yes"), ("560102", "HSR Layout", 89, "yes"),
         ("560076", "BTM Layout", 99, "no"), ("560066", "Whitefield", 149, "no"),
         ("560100", "Electronic City", 149, "no"), ("560064", "Yelahanka", 149, "no")]
zones = [dict(zip(["pincode", "area", "delivery_fee", "same_day_allowed"], z)) for z in ZONES]

customers = [{"customer_id": "C001", "name": "Amit Sharma", "phone": "9876500001",
              "email": "amit.sharma@example.com", "address": "12 MG Road, Bengaluru", "pincode": "560001",
              "preferences": "likes red roses", "created_at": (NOW - timedelta(days=300)).isoformat()}]
PREFS = ["", "", "likes red roses", "prefers white flowers", "no lilies (cat at home)", "loves orchids", "pastel colours"]
for i, n in enumerate(names[29:53], start=2):
    z = random.choice(zones)
    customers.append({"customer_id": f"C{i:03d}", "name": n, "phone": f"98766{i:05d}",
                      "email": f"{n.lower().replace(' ', '.')}@example.com",
                      "address": f"{random.randint(1, 200)} {random.choice(['1st Main', '5th Cross', '80 Feet Road', '12th Main'])}, {z["area"]}, Bengaluru",
                      "pincode": z["pincode"], "preferences": random.choice(PREFS),
                      "created_at": (NOW - timedelta(days=random.randint(10, 700))).isoformat()})
# one walk-in customer who is also a patient (same phone as P002)
customers[5]["phone"] = patients[1]["phone"]
customers[5]["name"] = patients[1]["name"]

price = {b["bouquet_id"]: b["price"] for b in bouquets} | {f["flower_id"]: f["price_per_stem"] for f in flowers}
OCC = {"B01": "anniversary", "B02": "birthday", "B03": "wedding", "B04": "birthday", "B05": "anniversary",
       "B06": "mothers_day", "B08": "get_well", "B09": "festival", "B10": "congratulations"}
CARDS = {"anniversary": "Happy anniversary, love!", "birthday": "Happy birthday!", "wedding": "Congratulations to the couple!",
         "mothers_day": "Love you, Mom", "get_well": "Get well soon!", "festival": "", "congratulations": "Well done!"}

raw = [("C001", "B01x1", -25, "evening", "delivery", "delivered")]
while len(raw) < 25:
    c = random.choice(customers[1:])
    off = random.randint(-30, 7)
    items = random.choice(["B01x1", "B02x1", "B03x1", "B04x1", "B06x1", "B08x1", "B10x1", "B05x1", "B09x2", "F01x12", "F05x6"])
    status = ("delivered" if random.random() < 0.9 else "cancelled") if off < 0 else \
             random.choice(["preparing", "out_for_delivery"]) if off == 0 else "confirmed"
    raw.append((c["customer_id"], items, off, random.choice(["morning", "afternoon", "evening"]),
                random.choices(["delivery", "pickup"], [4, 1])[0], status))
raw.sort(key=lambda r: r[2])
cust = {c["customer_id"]: c for c in customers}
fee_of = {z["pincode"]: z["delivery_fee"] for z in zones}
orders = []
for i, (cid, items, off, slot, dtype, status) in enumerate(raw, start=1):
    c = cust[cid]
    first = items.split("x")[0]
    item_total = sum(price[p.split("x")[0]] * int(p.split("x")[1]) for p in items.split(";"))
    fee = fee_of[c["pincode"]] if dtype == "delivery" else 0
    occ = OCC.get(first, "")
    orders.append({"order_id": f"O{i:04d}", "customer_id": cid, "items": items, "item_total": float(item_total),
                   "delivery_fee": fee, "total": float(item_total + fee), "delivery_type": dtype,
                   "delivery_date": (TODAY + timedelta(days=off)).isoformat(), "delivery_slot": slot,
                   "address": c["address"] if dtype == "delivery" else "Pickup at shop",
                   "pincode": c["pincode"] if dtype == "delivery" else "", "recipient_name": c["name"],
                   "card_message": CARDS.get(occ, ""), "occasion": occ, "status": status,
                   "created_at": (NOW + timedelta(days=min(off, 0) - random.randint(1, 5))).isoformat()})

if __name__ == "__main__":
    print(f"Writing sample data to {DATA_DIR} (today = {TODAY})")
    save("doctors", doctors)
    save("patients", patients)
    save("appointments", appointments)
    save("symptom_specialty_map", [dict(zip(["keyword", "specialty", "emergency"], s)) for s in SYMPTOMS])
    save("flowers", flowers)
    save("bouquets", bouquets)
    save("customers", customers)
    save("orders", orders)
    save("delivery_zones", zones)
