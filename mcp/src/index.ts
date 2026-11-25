import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { registerTools } from '../../web/src/ai/tools'
import { store } from '../../web/src/store'
import { supabase } from '../../web/src/supabase'

// Local MCP server (Claude Code / Claude Desktop on this computer). Signs in with your own
// account from the environment; the online server (web/api/mcp.ts) uses OAuth instead.
const EMAIL = process.env.IVY_EMAIL
const PASSWORD = process.env.IVY_PASSWORD
let started: Promise<void> | null = null

function ensureStarted() {
  started ??= (async () => {
    if (!EMAIL || !PASSWORD) throw new Error('Set IVY_EMAIL and IVY_PASSWORD in the MCP server environment.')
    const { error } = await supabase.auth.signInWithPassword({ email: EMAIL, password: PASSWORD })
    if (error) throw new Error(`Sign-in failed: ${error.message}`)
  })().catch((e) => { started = null; throw e })
  return started
}

const server = new McpServer({ name: 'ivy-sync', version: '0.2.0' })
registerTools(server, async () => {
  await ensureStarted()
  return store
})
await server.connect(new StdioServerTransport())
