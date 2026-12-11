import readline from 'node:readline/promises'
import { stdin as input, stdout as output } from 'node:process'
import { InteractiveAgent } from './agent.ts'
import { readDb } from './db.ts'
import { loadDotEnv } from './env.ts'

loadDotEnv()

async function main(): Promise<void> {
  const agent = new InteractiveAgent()
  const provider = agent.getProvider()

  console.log('\n==============================================================')
  console.log('  Interactive Multi-Tool AI Agent (Clinic + Florist)')
  console.log(`  Active Provider : ${provider}`)
  if (provider === 'simulator') {
    console.log('  Tip: Set GEMINI_API_KEY, OPENAI_API_KEY, or OLLAMA_MODEL in .env for live LLM.')
  }
  console.log('  Commands: "db" (view saved records), "reset", "exit"')
  console.log('==============================================================\n')
  console.log('Try saying:')
  console.log('  - "I want to book a teeth cleaning"')
  console.log('  - "Check clinic slots for tomorrow"')
  console.log('  - "Send red roses to Priya at 42 Park Street"\n')

  const rl = readline.createInterface({ input, output })

  try {
    while (true) {
      const userText = (await rl.question('You: ')).trim()
      if (!userText) continue

      if (userText.toLowerCase() === 'exit' || userText.toLowerCase() === 'quit') {
        console.log('Bye!')
        break
      }

      if (userText.toLowerCase() === 'reset') {
        agent.reset()
        console.log('Agent conversation memory cleared.\n')
        continue
      }

      if (userText.toLowerCase() === 'db') {
        console.log('\n--- Saved Database (data/db.json) ---')
        console.log(JSON.stringify(readDb(), null, 2))
        console.log('-------------------------------------\n')
        continue
      }

      const result = await agent.chat(userText)
      for (const log of result.toolLogs) {
        console.log(`\n[Tool Called] ${log.toolName}(${JSON.stringify(log.arguments)})`)
        console.log(`[Tool Output] ${JSON.stringify(log.result)}`)
      }
      console.log(`\nAgent: ${result.reply}\n`)
    }
  } finally {
    rl.close()
  }
}

main().catch(err => {
  console.error('Fatal error:', err)
  process.exit(1)
})
