import { searchFlightsTool } from './flightTool';
import { searchHotelsTool } from './hotelTool';
import { searchPlacesTool } from './placesTool';
import { getWeatherTool } from './weatherTool';
import { calculateBudgetTool } from './budgetTool';
import { recallTripsTool } from './memoryTool';

/** Every tool the agent may choose from. The LLM decides which to call. */
export const travelTools = [
  searchFlightsTool,
  searchHotelsTool,
  searchPlacesTool,
  getWeatherTool,
  calculateBudgetTool,
  recallTripsTool,
];

export { searchFlightsTool, searchHotelsTool, searchPlacesTool, getWeatherTool, calculateBudgetTool, recallTripsTool };
