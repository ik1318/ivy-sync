import type { IncomingMessage } from 'node:http'

/**
 * The site's public addresses. A fixed allow-list (never echoed straight from request headers),
 * so a forged Host header cannot make the sign-in metadata point anywhere else.
 * The first one is the main address; the old one keeps working so existing connectors don't break.
 */
export const ORIGINS = ['https://ivywallet.vercel.app', 'https://ivy-wallet-tau.vercel.app']
export const PUBLIC_ORIGIN = ORIGINS[0]

export function originFor(req: IncomingMessage): string {
  const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').toLowerCase()
  return ORIGINS.find((o) => o === `https://${host}`) ?? PUBLIC_ORIGIN
}
