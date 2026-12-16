#!/usr/bin/env node
// Minimal OAuth2 authorization-code + PKCE web client against FieldTwin's login system.
// Usage: node server.mjs, then open http://localhost:5555/, enter the account id to register
// this demo's customTab on, and register the printed manifest URL against that same account -
// CLIENT_ID overrides which customTab id to use; ACCOUNT_ID pre-fills the account id and skips
// the browser prompt.
//
// The browser runs the OAuth flow in app.js and keeps the tokens, as the FieldTwin login does.
// This server only serves the page, app.js and the manifest. It holds no token.
import http from 'node:http'
import { readFileSync } from 'node:fs'

const PORT = Number(process.env.PORT || 5555)
const LOGIN_URL = process.env.LOGIN_URL || 'http://futureon-webapp.lvh.me/login'
const BACKEND_URL = process.env.BACKEND_URL || 'http://futureon-backend.lvh.me'
const CLIENT_ID = process.env.CLIENT_ID
const ORIGIN = `http://localhost:${PORT}`
const REDIRECT_URI = `${ORIGIN}/callback`
const MANIFEST_URL = `${ORIGIN}/manifest`

// This integration registers itself via its own /manifest URL (paste it into the admin UI's
// "add by manifest URL" field, or PUT it to /API/v1.10/:accountId/integrations/manifest).
const MANIFEST = {
  id: process.env.MANIFEST_ID || 'oauth-demo-client',
  name: 'OAuth web demo',
  url: `${ORIGIN}/`,
  // Logging in with no project context mints an account-only token. Only projectAllFromUser
  // gives that token the user's projects; projectWideAccess alone leaves it with none.
  projectAllFromUser: true,
  redirectUris: [REDIRECT_URI, 'http://127.0.0.1:*/callback'],
}

// Defaults to the manifest's own id, so login works the moment it's registered, no restart
// needed; CLIENT_ID overrides it for a tab created some other way.
const TAB_ID = CLIENT_ID || MANIFEST.id

// The browser reads these values from the page. They hold no secret.
const BROWSER_CONFIG = {
  loginUrl: LOGIN_URL,
  backendUrl: BACKEND_URL,
  tabId: TAB_ID,
  redirectUri: REDIRECT_URI,
  manifestUrl: MANIFEST_URL,
  accountId: process.env.ACCOUNT_ID || '',
}

const APP_JS = readFileSync(new URL('./app.js', import.meta.url))

// Escape "<" so that the JSON cannot close its script element.
const configJson = JSON.stringify(BROWSER_CONFIG).replace(/</g, '\\u003c')

const PAGE = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>OAuth web demo</title>
    <style>
      body { font-family: monospace; max-width: 720px; margin: 40px auto; }
      .box { margin: 1em 0; padding: 1em; border: 1px solid #ccc; }
      .hint { font-size: 0.85em; color: #555; }
    </style>
    <script type="application/json" id="config">${configJson}</script>
    <script type="module" src="/app.js"></script>
  </head>
  <body><div id="app"></div></body>
</html>`

// The tokens live in localStorage. Any script of this origin can read them.
// Allow only app.js and calls to the FieldTwin backend.
const backendOrigin = new URL(BACKEND_URL).origin
const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'unsafe-inline'",
  `connect-src ${backendOrigin}`,
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')

const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
}

function handleRequest(req, res) {
  const url = new URL(req.url, ORIGIN)

  // localStorage and sessionStorage belong to one origin. The login returns to REDIRECT_URI.
  // Thus serve the demo on that origin only, for example not on 127.0.0.1.
  if (req.headers.host !== `localhost:${PORT}`) {
    res.writeHead(302, { Location: `${ORIGIN}${url.pathname}${url.search}` })
    res.end()
    return
  }

  if (url.pathname === '/manifest') {
    // Local dev tool only - wide open CORS so any origin (e.g. the admin UI) can fetch it directly.
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': '*',
      })
      res.end()
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
    res.end(JSON.stringify(MANIFEST, null, 2))
    return
  }

  if (url.pathname === '/app.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(APP_JS)
    return
  }

  // app.js reads the code and the state of /callback in the browser.
  if (url.pathname === '/' || url.pathname === '/callback') {
    res.writeHead(200, PAGE_HEADERS)
    res.end(PAGE)
    return
  }

  res.writeHead(404)
  res.end('not found')
}

const server = http.createServer(handleRequest)

server.on('error', (err) => {
  console.error('Server error:', err)
})

// A malformed HTTP request (not one of our own handler's errors) reaches here instead of crashing.
server.on('clientError', (err, socket) => {
  if (socket.writable) {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n')
  }
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`OAuth web demo listening on ${ORIGIN}`)
  // Show the FieldTwin instance. LOGIN_URL and BACKEND_URL change it.
  console.log(`FieldTwin login URL: ${LOGIN_URL}`)
  console.log(`FieldTwin backend URL: ${BACKEND_URL}`)
  console.log(`Manifest URL: ${MANIFEST_URL}`)
  console.log(
    BROWSER_CONFIG.accountId
      ? `Using client_id: ${BROWSER_CONFIG.accountId}:${TAB_ID}`
      : `Open ${ORIGIN}/ and enter the FieldTwin account id to continue (or set ACCOUNT_ID).`
  )
})
