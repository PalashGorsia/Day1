import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { getWeather } from '../services/weather.service';
import { isoDate, toJson, toolError } from './toolUtils';

export const getWeatherTool = tool(
  async (input) => {
    if (input.endDate < input.startDate) return toolError('openweather', 'endDate is before startDate');
    return toJson(await getWeather(input));
  },
  {
    name: 'getWeather',
    description:
      'Get the LIVE weather forecast for the destination on the travel dates. Forecasts exist only ~5 days ahead; ' +
      'dates beyond that are listed in datesWithoutForecast. Never present invented forecasts. ' +
      'You may mention general seasonal climate only if clearly labelled as general knowledge, not a forecast.',
    schema: z.object({
      city: z.string().min(2).describe('City name, optionally with country code, e.g. "Panaji,IN"'),
      startDate: isoDate,
      endDate: isoDate,
    }),
  },
);
