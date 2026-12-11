/**
 * OpenAI model factory.
 *
 * We use LangChain's ChatOpenAI wrapper (instead of the raw `openai` SDK)
 * because LangGraph nodes and ToolNode speak LangChain message types
 * (HumanMessage, AIMessage with `tool_calls`, ToolMessage).
 *
 * Under the hood, `model.bindTools(tools)` sends OpenAI's native
 * `tools: [{ type: "function", name, description, parameters }]` payload
 * to the Responses API, and the model answers with `tool_calls` that LangGraph executes.
 */
import { ChatOpenAI } from '@langchain/openai';
import { env } from '../config/env';

let cached: ChatOpenAI | null = null;

export function getChatModel(): ChatOpenAI {
  if (!cached) {
    cached = new ChatOpenAI({
      apiKey: env.OPENAI_API_KEY,
      model: env.OPENAI_MODEL,
      maxRetries: 2,
      timeout: 60_000,
      // Newer reasoning models (e.g. gpt-6-*) only support function tools on
      // the Responses API (/v1/responses), not /v1/chat/completions.
      useResponsesApi: true,
    });
  }
  return cached;
}
