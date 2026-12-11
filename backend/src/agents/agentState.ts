/**
 * LangGraph agent state.
 *
 * The state is a typed object that flows through every node of the graph.
 * Each node returns a PARTIAL update; each channel's `reducer` decides how the
 * update is merged into the existing value:
 *   - `messages` uses LangGraph's messagesStateReducer (append / update by id),
 *   - catalogs MERGE (so offer ids from earlier searches stay resolvable),
 *   - most other fields simply REPLACE.
 *
 * With the Postgres checkpointer, this entire object is persisted after every
 * node, keyed by thread_id (= conversation id). That is the agent's
 * short-term memory and what makes follow-up questions work.
 */
import { Annotation, MessagesAnnotation } from '@langchain/langgraph';
import type {
  BudgetBreakdown,
  FlightOption,
  HotelOption,
  Itinerary,
  PlaceResult,
  PlanStatus,
  ToolResult,
  TripRequirements,
  WeatherReport,
} from '../types/travel';

export type Intent = 'plan_trip' | 'modify_plan' | 'question' | 'smalltalk';

/** Channel whose new value replaces the old one. */
function replace<T>(defaultValue: () => T) {
  return Annotation<T>({ reducer: (_old: T, next: T) => next, default: defaultValue });
}

/** Channel that shallow-merges objects; passing `null` resets it. */
function mergeRecord<V>() {
  return Annotation<Record<string, V>, Record<string, V> | null>({
    reducer: (old, next) => (next === null ? {} : { ...old, ...next }),
    default: () => ({}),
  });
}

export const TravelState = Annotation.Root({
  // Conversation history: HumanMessage, AIMessage (+tool_calls), ToolMessage...
  ...MessagesAnnotation.spec,

  // Who we are planning for (set per request)
  userId: replace<string>(() => ''),
  // Long-term memory summary loaded from Postgres at the start of each turn
  memoryContext: replace<string>(() => ''),

  // Understanding
  intent: replace<Intent>(() => 'plan_trip'),
  requirements: replace<TripRequirements>(() => ({})),
  missingFields: replace<string[]>(() => []),
  assumptions: replace<string[]>(() => []),
  clarificationQuestion: replace<string | null>(() => null),

  // Latest tool observations (what the UI shows)
  flights: replace<ToolResult<FlightOption[]> | null>(() => null),
  hotels: replace<ToolResult<HotelOption[]> | null>(() => null),
  places: mergeRecord<ToolResult<PlaceResult[]>>(), // keyed by category
  weather: replace<ToolResult<WeatherReport> | null>(() => null),
  budget: replace<BudgetBreakdown | null>(() => null),

  // Every offer ever returned in this conversation, by id — lets calculateBudget
  // look up the REAL price for an id instead of trusting a number from the LLM.
  flightCatalog: mergeRecord<FlightOption>(),
  hotelCatalog: mergeRecord<HotelOption>(),

  // Output
  itinerary: replace<Itinerary | null>(() => null),
  status: replace<PlanStatus>(() => 'idle'),

  // Loop-control counters (reset at the start of every turn)
  toolIterations: replace<number>(() => 0),
  budgetOptimizations: replace<number>(() => 0),
  budgetNudged: replace<boolean>(() => false),
});

export type TravelStateType = typeof TravelState.State;
export type TravelStateUpdate = typeof TravelState.Update;
