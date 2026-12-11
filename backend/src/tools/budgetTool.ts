/**
 * calculateBudget tool.
 *
 * The LLM chooses WHICH flight and hotel (by id). The tool looks up their REAL
 * prices from the agent state's catalogs, takes travellers / dates / budget
 * from the extracted requirements, and does the arithmetic deterministically.
 * The LLM therefore cannot "hallucinate" a cheaper price into the budget.
 */
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { env } from '../config/env';
import { calculateBudget } from '../services/budget.service';
import { nightsBetween } from '../services/hotel.service';
import { readAgentState, toJson, toolError } from './toolUtils';

export const calculateBudgetTool = tool(
  async (input) => {
    const state = readAgentState();
    if (!state) return toolError('budget', 'Agent state not available');
    const req = state.requirements;

    const flight = input.flightOptionId ? state.flightCatalog[input.flightOptionId] ?? null : null;
    if (input.flightOptionId && !flight) {
      return toolError('budget', `Unknown flightOptionId "${input.flightOptionId}". Use an id returned by searchFlights.`);
    }
    const hotel = input.hotelOptionId ? state.hotelCatalog[input.hotelOptionId] ?? null : null;
    if (input.hotelOptionId && !hotel) {
      return toolError('budget', `Unknown hotelOptionId "${input.hotelOptionId}". Use an id returned by searchHotels.`);
    }

    const nights =
      hotel?.nights ?? (req.startDate && req.endDate ? nightsBetween(req.startDate, req.endDate) : Math.max(1, (req.durationDays ?? 2) - 1));
    const days = req.durationDays ?? nights + 1;

    const breakdown = calculateBudget({
      currency: req.currency ?? env.DEFAULT_CURRENCY,
      travellers: req.travellers ?? 1,
      days,
      nights,
      travelStyle: input.travelStyle ?? req.travelStyle ?? 'midrange',
      budgetLimit: req.budget ?? null,
      flight,
      flightNote: state.flights?.message ?? undefined,
      hotel,
      hotelNote: state.hotels?.message ?? undefined,
      overrides: {
        foodPerPersonPerDay: input.foodPerPersonPerDay,
        localTransportPerDay: input.localTransportPerDay,
        activitiesPerPersonPerDay: input.activitiesPerPersonPerDay,
      },
    });

    return toJson({ status: 'ok', source: 'estimate', provider: 'budget_calculator', fetchedAt: breakdown.calculatedAt, data: breakdown });
  },
  {
    name: 'calculateBudget',
    description:
      'Calculate the total trip cost from a selected flight offer id and hotel offer id (from earlier search results) ' +
      'plus estimated food, local transport, activities and a misc buffer. Uses the travellers, dates and budget from the ' +
      "user's requirements and reports whether the plan is within budget. Pass null for an id if no live option exists. " +
      'Call it again after choosing cheaper options to recalculate.',
    schema: z.object({
      flightOptionId: z.string().nullable().describe('id of the chosen flight from searchFlights, or null'),
      hotelOptionId: z.string().nullable().describe('id of the chosen hotel from searchHotels, or null'),
      travelStyle: z.enum(['budget', 'midrange', 'luxury']).nullable().describe('Spending style for daily estimates, or null to use the user preference'),
      foodPerPersonPerDay: z.number().positive().nullable().describe('Override food estimate per person per day, or null'),
      localTransportPerDay: z.number().positive().nullable().describe('Override local transport estimate per day, or null'),
      activitiesPerPersonPerDay: z.number().positive().nullable().describe('Override activities estimate per person per day, or null'),
    }),
  },
);
