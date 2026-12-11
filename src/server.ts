import http from 'node:http'
import { InteractiveAgent } from './agent.ts'
import { readDb } from './db.ts'
import { loadDotEnv } from './env.ts'
import { renderWebUi } from './ui.ts'

loadDotEnv()

const PORT = Number(process.env.PORT ?? 3001)
const agent = new InteractiveAgent()

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', chunk => chunks.push(Buffer.from(chunk)))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(payload))
}

const server = http.createServer(async (req, res) => {
  try {
    const url = req.url ?? '/'

    if (req.method === 'GET' && url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(renderWebUi(agent.getProvider()))
      return
    }

    if (req.method === 'GET' && url === '/api/db') {
      sendJson(res, 200, readDb())
      return
    }

    if (req.method === 'POST' && url === '/api/reset') {
      agent.reset()
      sendJson(res, 200, { ok: true })
      return
    }

    if (req.method === 'POST' && url === '/api/chat') {
      const raw = await readBody(req)
      const body = JSON.parse(raw || '{}') as { message?: unknown }
      if (typeof body.message !== 'string' || !body.message.trim()) {
        sendJson(res, 400, { error: 'message is required' })
        return
      }
      const result = await agent.chat(body.message.trim())
      sendJson(res, 200, result)
      return
    }

    sendJson(res, 404, { error: 'Not found' })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Internal server error'
    sendJson(res, 500, { error: message })
  }
})

server.listen(PORT, () => {
  console.log(`\nInteractive AI Agent Web UI running at http://localhost:${PORT}`)
  console.log(`Active Provider: ${agent.getProvider()}`)
  console.log('Press Ctrl+C to stop.\n')
})
