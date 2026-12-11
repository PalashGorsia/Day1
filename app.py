"""Streamlit chat UI for the booking agent.  Run:  streamlit run app.py"""
import json

import streamlit as st

from agent import BookingAgent, OllamaError

st.set_page_config(page_title="Booking Agent", page_icon="📅")
st.title("📅 Booking Agent")
if "agent" not in st.session_state:
    st.session_state.agent = BookingAgent()
    st.session_state.chat = []  # (role, text, tool_logs)
st.caption("CityCare Clinic appointments · Petal & Stem Florist orders · "
           f"brain: {st.session_state.agent.brain_name}")

with st.sidebar:
    st.subheader("Try saying")
    st.markdown("- I need to see a dentist tomorrow\n"
                "- Send 12 red roses to my mom on Friday\n"
                "- I want to book something\n"
                "- Check my appointment #1")
    if st.button("New conversation"):
        st.session_state.agent.reset()
        st.session_state.chat = []
        st.rerun()
    show_tools = st.toggle("Show tool calls", value=True)

for role, text, logs in st.session_state.chat:
    with st.chat_message(role):
        if logs and show_tools:
            with st.expander(f"🔧 {len(logs)} tool call(s)"):
                for line in logs:
                    st.code(line, language="text")
        st.markdown(text)

if prompt := st.chat_input("How can I help?"):
    st.session_state.chat.append(("user", prompt, []))
    with st.chat_message("user"):
        st.markdown(prompt)

    logs: list[str] = []

    def on_tool(name, args, result, is_error):
        mark = "❌" if is_error else "✅"
        logs.append(f"{mark} {name}({json.dumps(args)})\n→ {result}")

    with st.chat_message("assistant"):
        with st.spinner("Thinking..."):
            try:
                reply = st.session_state.agent.chat(prompt, on_tool=on_tool)
            except OllamaError as e:
                reply = f"⚠️ {e}"
        if logs and show_tools:
            with st.expander(f"🔧 {len(logs)} tool call(s)"):
                for line in logs:
                    st.code(line, language="text")
        st.markdown(reply)
    st.session_state.chat.append(("assistant", reply, logs))
