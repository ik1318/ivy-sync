import type { IncomingMessage, ServerResponse } from 'node:http'
import { SUPABASE_URL } from '../src/supabase'
import { PUBLIC_ORIGIN } from './origin'

/** OAuth protected-resource metadata (RFC 9728): tells AI apps to sign in through Supabase Auth. */
export default function handler(_req: IncomingMessage, res: ServerResponse) {
  res.statusCode = 200
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'public, max-age=300')
  res.end(JSON.stringify({
    resource: `${PUBLIC_ORIGIN}/api/mcp`,
    authorization_servers: [`${SUPABASE_URL}/auth/v1`],
    bearer_methods_supported: ['header'],
    resource_name: 'Ivy Wallet',
  }))
}
