import type Anthropic from "@anthropic-ai/sdk";

export const tools: Anthropic.Tool[] = [
  {
    name: "browser_goto",
    description: "Open a URL in the browser and return a snapshot of the page (text plus numbered interactive elements).",
    input_schema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
  },
  {
    name: "browser_snapshot",
    description: "Return a fresh snapshot of the current page. Element ids change after each snapshot.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "browser_click",
    description: "Click an element by its id from the latest snapshot. Returns the new snapshot.",
    input_schema: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
  },
  {
    name: "browser_fill",
    description: "Type text into an input or textarea by id. Never use for passwords or card numbers.",
    input_schema: { type: "object", properties: { id: { type: "integer" }, text: { type: "string" } }, required: ["id", "text"] },
  },
  {
    name: "browser_select",
    description: "Choose an option in a select dropdown by visible label or value.",
    input_schema: { type: "object", properties: { id: { type: "integer" }, option: { type: "string" } }, required: ["id", "option"] },
  },
  {
    name: "browser_press",
    description: "Press a keyboard key such as Enter or Tab. Returns the new snapshot.",
    input_schema: { type: "object", properties: { key: { type: "string" } }, required: ["key"] },
  },
  {
    name: "ask_user",
    description: "Ask the person a question when information is missing or a choice is needed (available slots, which provider, insurance, contact details).",
    input_schema: { type: "object", properties: { question: { type: "string" } }, required: ["question"] },
  },
  {
    name: "request_confirmation",
    description: "Show the final booking summary and wait for approval. Required before clicking any final submit, confirm or book button.",
    input_schema: {
      type: "object",
      properties: { summary: { type: "string", description: "Provider, service, date, time, location, name, fees, cancellation policy" } },
      required: ["summary"],
    },
  },
  {
    name: "save_booking",
    description: "Record a completed booking locally after submission succeeded.",
    input_schema: {
      type: "object",
      properties: {
        provider: { type: "string" },
        service: { type: "string" },
        datetime: { type: "string", description: "ISO 8601 or clear local date and time" },
        location: { type: "string" },
        confirmationNumber: { type: "string" },
        notes: { type: "string" },
      },
      required: ["provider", "service", "datetime"],
    },
  },
];
