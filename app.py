"""REST API for web / WhatsApp integration.  Run:  uvicorn app:app --reload"""
import uuid

from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI  # noqa: E402
from fastapi.responses import HTMLResponse  # noqa: E402
from pydantic import BaseModel  # noqa: E402

from clinic.agents import AGENTS, OutOfQuota, Session  # noqa: E402
from clinic.db import get_conn, init_db  # noqa: E402

init_db()
app = FastAPI(title="Clinic Agents")
SESSIONS: dict[str, Session] = {}  # use Redis/DB in production


class ChatIn(BaseModel):
    message: str
    session_id: str | None = None


@app.post("/chat")
def chat(body: ChatIn):
    sid = body.session_id or str(uuid.uuid4())
    session = SESSIONS.setdefault(sid, Session())
    try:
        reply = session.chat(body.message)
    except OutOfQuota:
        reply = "Sorry, our assistant is busy right now. Please try again in a little while or call the clinic."
    return {"session_id": sid, "agent": AGENTS[session.active_agent].name, "reply": reply}


@app.get("/admin/appointments")
def appointments():
    with get_conn() as c:
        rows = c.execute(
            "SELECT a.id, p.name AS patient, p.phone, d.name AS doctor, s.slot_date, s.slot_time, a.status, a.reason "
            "FROM appointments a JOIN patients p ON p.id=a.patient_id JOIN slots s ON s.id=a.slot_id "
            "JOIN doctors d ON d.id=s.doctor_id ORDER BY a.id DESC"
        ).fetchall()
    return [dict(r) for r in rows]


@app.get("/admin/orders")
def orders():
    with get_conn() as c:
        rows = c.execute(
            "SELECT o.*, p.name AS patient, p.phone FROM orders o JOIN patients p ON p.id=o.patient_id ORDER BY o.id DESC"
        ).fetchall()
    return [dict(r) for r in rows]


@app.get("/", response_class=HTMLResponse)
def home():
    return """<!doctype html><html><head><meta charset="utf-8"><title>Clinic Assistant</title>
<style>body{font-family:system-ui;max-width:640px;margin:30px auto;padding:0 12px}
#log{border:1px solid #ccc;border-radius:8px;height:420px;overflow:auto;padding:10px}
.u{text-align:right;color:#0b5} .b{color:#333} .a{font-size:11px;color:#888}
form{display:flex;gap:8px;margin-top:10px} input{flex:1;padding:10px}</style></head><body>
<h2>🏥 Clinic Assistant</h2><div id="log"></div>
<form id="f"><input id="m" placeholder="e.g. I want to see a dermatologist tomorrow" autofocus><button>Send</button></form>
<script>let sid=null;const log=document.getElementById('log');
function add(c,t,a){const d=document.createElement('div');d.className=c;d.innerHTML=(a?'<div class=a>'+a+'</div>':'')+t.replace(/\\n/g,'<br>');log.appendChild(d);log.scrollTop=1e9}
document.getElementById('f').onsubmit=async e=>{e.preventDefault();const m=document.getElementById('m');const t=m.value.trim();if(!t)return;m.value='';add('u',t);
add('a','typing...');const r=await fetch('/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:t,session_id:sid})});
log.lastChild.remove();const j=await r.json();sid=j.session_id;add('b',j.reply,j.agent)}</script></body></html>"""
