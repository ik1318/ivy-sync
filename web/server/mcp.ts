import type { IncomingMessage, ServerResponse } from 'node:http'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createClient } from '@supabase/supabase-js'
import { registerTools } from '../src/ai/tools'
import { Store } from '../src/store'
import { SUPABASE_KEY, SUPABASE_URL } from '../src/supabase'
import { originFor } from './origin'

/**
 * Online MCP endpoint for AI apps (e.g. Claude custom connectors on web and phone).
 *
 * Security model:
 *  - No secret or admin key exists here. Each request must carry an OAuth access token that
 *    Supabase issued to an AI app *you approved* on /oauth/consent.
 *  - The token is checked with Supabase on every request (so revoked access stops at once),
 *    and must be an OAuth token (has client_id); plain browser session tokens are refused.
 *  - All database access uses that token, so row-level security limits it to your own rows.
 *  - Stateless: nothing is stored or logged here.
 */

type Req = IncomingMessage & { body?: unknown }

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v)
  res.end(JSON.stringify(body))
}

function unauthorized(req: IncomingMessage, res: ServerResponse, description: string) {
  send(res, 401, { error: 'invalid_token', error_description: description }, {
    'WWW-Authenticate': `Bearer error="invalid_token", resource_metadata="${originFor(req)}/.well-known/oauth-protected-resource"`,
  })
}

function jwtClaims(token: string): Record<string, unknown> | null {
  try {
    const part = token.split('.')[1]
    return JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'))
  } catch {
    return null
  }
}

export default async function handler(req: Req, res: ServerResponse) {
  const header = req.headers.authorization ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!token) return unauthorized(req, res, 'Sign in required')

  // Only OAuth tokens issued to an approved AI app are accepted here.
  const claims = jwtClaims(token)
  if (!claims || typeof claims.client_id !== 'string') return unauthorized(req, res, 'An OAuth access token is required')

  const client = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  })
  const { data, error } = await client.auth.getUser(token) // verifies signature, expiry and revocation
  if (error || !data.user) return unauthorized(req, res, 'Token is invalid, expired or revoked')

  if (req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' }, { Allow: 'POST' })

  const server = new McpServer({ name: 'ivy-wallet', version: '1.0.0' })
  const store = new Store(client, data.user.id)
  registerTools(server, async () => store)
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.on('close', () => {
    void transport.close()
    void server.close()
  })
  try {
    await server.connect(transport)
    await transport.handleRequest(req, res, req.body)
  } catch {
    if (!res.headersSent) send(res, 500, { error: 'server_error' })
  }
}
