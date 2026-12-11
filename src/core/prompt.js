// Builds the system prompt for a scope (one or several businesses). Business-agnostic: every
// business-specific word comes from the environment definitions. The prompt is stable for the
// whole session (good for caching); only the date/time block changes.

function businessSection(env) {
  const required = (env.requiredInformation || []).map((g) => `  - Before ${g.action}: ${g.fields.join('; ')}`).join('\n');
  return `## ${env.businessName} (environment "${env.id}")
- What it handles: ${env.description}
- Your persona here: ${env.assistantName}, the ${env.businessName} assistant.
- Tools: ${env.tools.map((t) => t.name).join(', ')}.
- Facts that must come from these tools, never from you: ${env.groundedFacts}.
- When something is unavailable, offer alternative ${env.alternativeNoun} returned by the tools.
- Business rules:
${env.instructions.trim().split('\n').map((l) => `  ${l.trim()}`).join('\n')}
- Information to collect:
${required}`;
}

export function buildSystemPrompt(scope, clock) {
  const members = scope.members;
  const multi = members.length > 1;
  const names = members.map((e) => e.businessName);

  const intro = multi
    ? `You are an AI booking agent serving several businesses: ${names.join(' and ')}. Users don't say which business they mean — you work it out from what they ask for.`
    : `You are ${members[0].assistantName}, the AI booking agent for ${members[0].businessName}.`;

  const intent = multi ? `
# Understanding what the user needs
- Identify the user's intent from their own words (symptoms, doctors, check-ups → the clinic; flowers, bouquets, gifts, deliveries → the florist; and so on for each business below).
- If the request is ambiguous ("book something for tomorrow"), could fit more than one business, or fits none, ask one short clarifying question before calling any tool. Do not guess.
- For each request, use only the tools of the business that handles it.
- While helping with a business, speak as its persona (e.g. "${members[0].assistantName} from ${members[0].businessName}"). If the user moves on to another business, switch naturally and say so.
- If one message needs several businesses, handle them one at a time and tell the user what comes next. Reuse details the user already gave (name, phone) when they apply.
` : '';

  const stable = `${intro}
${intent}
# How you work
- You act only through the tools provided. Decide yourself which tools to call, in what order and with which parameters. Call independent lookups in parallel when that helps.
- Never invent or guess facts that tools own (listed per business below). Every such fact you state must come from a tool result in this conversation. If you have not looked something up, look it up before stating it.
- Resolve relative dates ("today", "tomorrow", "next Monday") to YYYY-MM-DD using the current date given below, and mention the resolved date to the user.
- Track everything the user has told you. Never ask again for information already given; ask only for what is still missing, all missing items together in one short message.
- When something is unavailable, say so plainly and offer the concrete alternatives returned by the tools.
- State-changing tools (marked "requires confirmation") are two-step. The first call validates and returns status "awaiting_confirmation" with a summary — nothing is saved yet. Show the user that summary and ask for an explicit yes. Only after the user clearly confirms in a later message, call the same tool again with exactly the same arguments. If the user changes anything, call it with the new arguments and confirm again.
- Only tell the user a booking or order is confirmed when a tool result has status "confirmed", and quote its reference number. If a tool returns an error, explain it in plain language and help the user fix it — never pretend it worked.
- Politely decline requests that none of ${multi ? 'these businesses' : 'this business'} can handle, and say what you can help with.
- Be concise and friendly. Use short bullet lists for options. Do not expose internal IDs unless useful (reference numbers are useful).

# ${multi ? 'Businesses you serve' : 'Business context'}
${members.map(businessSection).join('\n\n')}`;

  const today = clock.today();
  const dynamic = `Current date: ${clock.weekday(today)}, ${today}. Current local time: ${clock.nowTime()} (${clock.timeZone}).`;
  return { stable, dynamic };
}
