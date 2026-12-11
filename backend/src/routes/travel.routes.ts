import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import * as c from '../controllers/travel.controller';
import { requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';

// LLM calls cost money: throttle the agent endpoints per user/IP.
const agentLimiter = rateLimit({ windowMs: 60_000, limit: 15, standardHeaders: 'draft-8', legacyHeaders: false });

export const travelRouter = Router();
travelRouter.use(requireAuth);

// One-shot planning (JSON)
travelRouter.post('/plan', agentLimiter, validateBody(c.MessageSchema), c.planTrip);

// Conversations (each one is a LangGraph thread)
travelRouter.post('/conversations', c.createConversation);
travelRouter.get('/conversations', c.listConversations);
travelRouter.get('/conversations/:id', c.getConversation);
travelRouter.delete('/conversations/:id', c.deleteConversation);
travelRouter.post('/conversations/:id/messages', agentLimiter, validateBody(c.MessageSchema), c.sendMessage);

// Saved itineraries / travel history
travelRouter.post('/trips', validateBody(c.SaveTripSchema), c.saveTrip);
travelRouter.get('/trips', c.listTrips);
travelRouter.get('/trips/:id', c.getTrip);
travelRouter.patch('/trips/:id', validateBody(c.TripStatusSchema), c.updateTripStatus);
travelRouter.delete('/trips/:id', c.deleteTrip);

// Long-term preferences
travelRouter.get('/preferences', c.getPreferences);
travelRouter.put('/preferences', validateBody(c.PreferencesSchema), c.updatePreferences);
travelRouter.delete('/preferences/:key', c.deletePreference);
