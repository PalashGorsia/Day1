/**
 * recallTrips tool — gives the agent on-demand access to long-term memory
 * (saved trips) so it can answer follow-ups like "how much did my Goa trip cost?"
 * or "plan something similar to my last trip".
 */
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { getTrip, listTrips } from '../services/memory.service';
import { readAgentState, toJson, toolError } from './toolUtils';

export const recallTripsTool = tool(
  async (input, config) => {
    // userId comes from the trusted run config, never from the LLM.
    const userId = (config?.configurable?.userId as string | undefined) ?? readAgentState()?.userId;
    if (!userId) return toolError('memory', 'No user context');

    try {
      if (input.tripId) {
        const trip = await getTrip(userId, input.tripId);
        const plan = trip.plan;
        return toJson({
          status: 'ok',
          source: 'user_provided',
          provider: 'memory',
          fetchedAt: new Date().toISOString(),
          data: {
            id: trip.id,
            title: trip.title,
            status: trip.status,
            requirements: plan.requirements,
            budget: plan.budget,
            itinerary: plan.itinerary,
          },
        });
      }
      const trips = await listTrips(userId, 20);
      return toJson({ status: trips.length ? 'ok' : 'no_results', source: 'user_provided', provider: 'memory', fetchedAt: new Date().toISOString(), data: trips });
    } catch (err) {
      return toolError('memory', (err as Error).message);
    }
  },
  {
    name: 'recallTrips',
    description:
      "Retrieve the user's saved trips and travel history from long-term memory. " +
      'Call with tripId=null to list trips, or with a tripId to get the full saved plan (requirements, budget, itinerary).',
    schema: z.object({
      tripId: z.string().uuid().nullable().describe('Trip id from the memory context, or null to list all trips'),
    }),
  },
);
