// Browser side of the OAuth2 web login demo.
// The browser runs the authorization-code + PKCE flow and calls FieldTwin directly.
// The token pair stays in the browser, as with the FieldTwin login itself:
// localStorage key "credentials", shape { authenticated: { token, refresh_token } }.
// All tabs of one browser profile share it. A private window has its own.

const config = JSON.parse(document.getElementById('config').textContent)

const CREDENTIALS_KEY = 'credentials'
const ACCOUNT_KEY = 'oauthDemoAccountId'
// The PKCE verifier and the state stay in the tab that started the login.
const PENDING_KEY = 'oauthDemoPending'
const PENDING_TTL_MS = 5 * 60 * 1000

const root = document.getElementById('app')
let notice = ''

function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag)
  for (const [name, value] of Object.entries(attributes)) {
    if (name.startsWith('on')) {
      node.addEventListener(name.slice(2), value)
    } else if (name === 'style') {
      node.style.cssText = value
    } else {
      node.setAttribute(name, value)
    }
  }
  const visibleChildren = children.filter((child) => child !== null && child !== undefined && child !== false)
  node.append(...visibleChildren)
  return node
}

function toBase64Url(bytes) {
  const binary = String.fromCharCode(...bytes)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function decodeJwt(token) {
  const decodePart = (part) => {
    const binary = atob(part.replace(/-/g, '+').replace(/_/g, '/'))
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
    const text = new TextDecoder().decode(bytes)
    return JSON.parse(text)
  }
  const [headerPart, payloadPart] = token.split('.')
  return { header: decodePart(headerPart), payload: decodePart(payloadPart) }
}

// A reset stores an empty string. It hides the ACCOUNT_ID default until the next entry.
function readAccountId() {
  const stored = localStorage.getItem(ACCOUNT_KEY)
  return stored !== null ? stored : config.accountId
}

function clientIdFor(accountId) {
  return `${accountId}:${config.tabId}`
}

function readCredentials() {
  try {
    const credentials = JSON.parse(localStorage.getItem(CREDENTIALS_KEY))
    return credentials?.authenticated?.token ? credentials : undefined
  } catch {
    return undefined
  }
}

function writeCredentials(token, refreshToken, clientId) {
  const credentials = { authenticated: { token, refresh_token: refreshToken }, clientId }
  localStorage.setItem(CREDENTIALS_KEY, JSON.stringify(credentials))
}

// FieldTwin answers OAuth errors as { error, error_description }. Other errors can be plain text.
async function readError(response) {
  const text = await response.text()
  try {
    const data = JSON.parse(text)
    return data.error_description || data.error || `HTTP ${response.status}`
  } catch {
    return `HTTP ${response.status}`
  }
}

async function startLogin(clientId) {
  const verifierBytes = crypto.getRandomValues(new Uint8Array(32))
  const codeVerifier = toBase64Url(verifierBytes)
  const verifierData = new TextEncoder().encode(codeVerifier)
  const digest = await crypto.subtle.digest('SHA-256', verifierData)
  const digestBytes = new Uint8Array(digest)
  const codeChallenge = toBase64Url(digestBytes)
  const stateBytes = crypto.getRandomValues(new Uint8Array(16))
  const state = toBase64Url(stateBytes)
  // Keep the client_id of this login. A reset in another tab must not change it.
  const pending = { state, codeVerifier, clientId, createdAt: Date.now() }
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending))

  const authorizeUrl = new URL(config.loginUrl)
  authorizeUrl.searchParams.set('client_id', clientId)
  authorizeUrl.searchParams.set('redirect_uri', config.redirectUri)
  authorizeUrl.searchParams.set('code_challenge', codeChallenge)
  authorizeUrl.searchParams.set('code_challenge_method', 'S256')
  authorizeUrl.searchParams.set('state', state)
  window.location.assign(authorizeUrl.toString())
}

// Exchange the code of the /callback URL for a token pair.
async function finishLogin() {
  const params = new URLSearchParams(window.location.search)
  let pending
  try {
    pending = JSON.parse(sessionStorage.getItem(PENDING_KEY))
  } catch {
    pending = undefined
  }
  sessionStorage.removeItem(PENDING_KEY)
  // Remove the code from the address bar and from the history.
  history.replaceState(null, '', '/')

  const error = params.get('error')
  if (error) {
    return `Login declined: ${error}.`
  }
  const isValid =
    pending && pending.state === params.get('state') && Date.now() - pending.createdAt <= PENDING_TTL_MS
  if (!params.get('code') || !isValid) {
    return 'Invalid callback: missing, unrecognized or expired state. Log in again.'
  }

  const exchangeBody = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: pending.clientId,
    code: params.get('code'),
    redirect_uri: config.redirectUri,
    code_verifier: pending.codeVerifier,
  }).toString()
  const response = await fetch(`${config.backendUrl}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: exchangeBody,
  })
  if (!response.ok) {
    const reason = await readError(response)
    return `Token exchange failed: ${reason}`
  }
  const data = await response.json()
  writeCredentials(data.access_token, data.refresh_token, pending.clientId)
  return `Logged in. expires_in: ${data.expires_in}s.`
}

// A real resource call. Only a call that resolves rights shows an ended login.
async function testJwt(credentials) {
  const token = credentials.authenticated.token
  const { payload } = decodeJwt(token)
  const response = await fetch(`${config.backendUrl}/API/v2.0/accounts/${payload.accountId}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  return response.ok
    ? 'JWT still works: GET /API/v2.0/accounts/:accountId -> 200.'
    : `JWT no longer works: GET /API/v2.0/accounts/:accountId -> HTTP ${response.status}.`
}

async function refresh(credentials) {
  const refreshToken = credentials.authenticated.refresh_token
  const refreshBody = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: credentials.clientId,
    refresh_token: refreshToken,
  }).toString()
  const response = await fetch(`${config.backendUrl}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: refreshBody,
  })
  // A 5xx answer changes nothing. Keep the refresh token.
  if (response.status >= 500) {
    return `Refresh failed: FieldTwin could not check this login now (HTTP ${response.status}). Refresh again later.`
  }
  if (!response.ok) {
    const reason = await readError(response)
    return `Refresh failed: ${reason}. Log in again.`
  }
  const data = await response.json()
  // FieldTwin sends no new refresh_token. Keep the one from the login.
  const nextRefreshToken = data.refresh_token || refreshToken
  writeCredentials(data.access_token, nextRefreshToken, credentials.clientId)
  return `Refreshed: a new access_token (the refresh_token is reused). expires_in: ${data.expires_in}s.`
}

// End every login of this user to this app.
async function revokeApp(credentials, clientId) {
  const encodedClientId = encodeURIComponent(clientId)
  const response = await fetch(`${config.backendUrl}/oauth/authorizations/${encodedClientId}/revoke`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${credentials.authenticated.token}` },
  })
  if (response.ok) {
    return `Revoked access for ${clientId}. Every login of this app ended.`
  }
  const reason = await readError(response)
  return `Failed to revoke ${clientId}: ${reason}`
}

// End this login only, with RFC 7009 revocation.
// Other logins of the same user to this app stay valid.
// Send the refresh token. It also ends the access token of the same login.
async function logOut(credentials) {
  const revokeBody = new URLSearchParams({
    token: credentials.authenticated.refresh_token,
    token_type_hint: 'refresh_token',
    client_id: credentials.clientId,
  }).toString()
  let message
  // A 5xx answer or a network failure ends nothing. Keep the tokens.
  let isRetryLater = false
  try {
    const response = await fetch(`${config.backendUrl}/oauth/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: revokeBody,
    })
    if (response.ok) {
      message = 'Logged out. This login ended on FieldTwin. Its tokens no longer work.'
    } else if (response.status >= 500) {
      isRetryLater = true
      message = `FieldTwin could not end this login now (HTTP ${response.status}). The tokens are kept. Log out again later.`
    } else {
      const reason = await readError(response)
      message = `Logged out here. FieldTwin did not end this login: POST /oauth/revoke -> ${reason}.`
    }
  } catch (e) {
    isRetryLater = true
    message = `Could not reach FieldTwin to end this login: ${e.message}. The tokens are kept. Log out again later.`
  }
  if (!isRetryLater) {
    localStorage.removeItem(CREDENTIALS_KEY)
  }
  return message
}

async function runAction(action) {
  try {
    notice = await action()
  } catch (e) {
    notice = `Failed: ${e.message}`
  }
  render()
}

function instanceLine() {
  return el(
    'p',
    { style: 'color: #666;' },
    'FieldTwin login: ',
    el('code', {}, config.loginUrl),
    el('br'),
    'FieldTwin backend: ',
    el('code', {}, config.backendUrl)
  )
}

function accountForm() {
  const input = el('input', {
    type: 'text',
    name: 'accountId',
    placeholder: 'account id',
    required: '',
    style: 'width: 60%; font-family: monospace; padding: 0.4em;',
  })
  const onsubmit = (event) => {
    event.preventDefault()
    const accountId = input.value.trim()
    if (!accountId) {
      return
    }
    localStorage.setItem(ACCOUNT_KEY, accountId)
    notice = ''
    render()
  }
  return el(
    'div',
    { class: 'box' },
    el('p', {}, "Enter the FieldTwin account id to register this demo's customTab on:"),
    el('form', { onsubmit }, input, ' ', el('button', { type: 'submit' }, 'Continue'))
  )
}

function accountLine(accountId) {
  const onclick = () => {
    localStorage.setItem(ACCOUNT_KEY, '')
    localStorage.removeItem(CREDENTIALS_KEY)
    notice = 'Account reset. The tokens of this browser were forgotten. The login stays live on FieldTwin.'
    render()
  }
  const clientId = clientIdFor(accountId)
  return el(
    'p',
    {},
    'Account: ',
    el('code', {}, accountId),
    ' (client_id: ',
    el('code', {}, clientId),
    ') ',
    el('button', { onclick }, 'Reset account')
  )
}

function manifestBox() {
  const input = el('input', {
    id: 'manifestUrl',
    type: 'text',
    readonly: '',
    value: config.manifestUrl,
    style: 'width: 80%; font-family: monospace; padding: 0.4em;',
  })
  input.addEventListener('click', () => input.select())
  const copyButton = el('button', {}, 'Copy')
  copyButton.addEventListener('click', async () => {
    await navigator.clipboard.writeText(config.manifestUrl)
    copyButton.textContent = 'Copied!'
    setTimeout(() => {
      copyButton.textContent = 'Copy'
    }, 1500)
  })
  return el(
    'div',
    { class: 'box' },
    el('label', { for: 'manifestUrl' }, 'Integration manifest URL (paste into "add integration by manifest URL"):'),
    el('br'),
    input,
    ' ',
    copyButton
  )
}

// Show what GET /oauth/authorizations returns for this token.
// FieldTwin limits an integration token to its own authorization.
async function fillAuthorization(container, credentials) {
  const response = await fetch(`${config.backendUrl}/oauth/authorizations`, {
    headers: { Authorization: `Bearer ${credentials.authenticated.token}` },
  })
  if (!response.ok) {
    container.replaceChildren(el('p', {}, `Could not check this app's authorization: HTTP ${response.status}`))
    return
  }
  const apps = (await response.json()) || []
  if (!apps.length) {
    container.replaceChildren(el('p', {}, 'No authorization found for this app. It may already have been revoked.'))
    return
  }
  const items = apps.map((app) => {
    const onclick = () => runAction(() => revokeApp(credentials, app.clientId))
    // Each live login of the app is one session, oldest first.
    // "current" marks the session of this token.
    const sessions = app.sessions || []
    const sessionItems = sessions.map((session) => {
      const marker = session.current ? ' (this login)' : ''
      return el('li', {}, `started ${session.startedAt} - ${session.label}${marker}`)
    })
    return el(
      'li',
      { style: 'margin-bottom: 0.5em;' },
      `${app.name || app.clientId} - ${sessions.length} live login(s) `,
      el('button', { onclick }, 'Revoke (ends every login)'),
      el('ul', {}, ...sessionItems)
    )
  })
  container.replaceChildren(el('ul', {}, ...items))
}

function loggedInView(credentials, accountId) {
  const token = credentials.authenticated.token
  const { header, payload } = decodeJwt(token)
  const refreshPayload = decodeJwt(credentials.authenticated.refresh_token).payload
  // FieldTwin never renews the refresh_token. Its expiry is the end of this login.
  const validUntil = new Date(refreshPayload.exp * 1000).toISOString()
  const authorization = el('div', {}, el('p', {}, 'Loading...'))
  fillAuthorization(authorization, credentials).catch((e) => {
    authorization.replaceChildren(el('p', {}, `Could not check this app's authorization: ${e.message}`))
  })
  const loginAgain = () => runAction(() => startLogin(clientIdFor(accountId)))
  return [
    el('p', {}, `Login valid until: ${validUntil} (the refresh token is never renewed - log in again after that)`),
    el('h3', {}, "This app's authorization"),
    el(
      'p',
      { class: 'hint' },
      'FieldTwin restricts an integration-scoped token to seeing and revoking only its own authorization. ' +
        "The full list of apps you've connected is in your FieldTwin user settings, Connected Apps."
    ),
    authorization,
    el(
      'p',
      {},
      el('button', { onclick: () => runAction(() => testJwt(credentials)) }, 'Test JWT (GET /API/v2.0/accounts/:accountId)'),
      ' ',
      el('button', { onclick: () => runAction(() => refresh(credentials)) }, 'Refresh (POST /oauth/token grant_type=refresh_token)'),
      ' ',
      el('button', { onclick: () => runAction(() => logOut(credentials)) }, 'Log out (POST /oauth/revoke)'),
      ' ',
      el('button', { onclick: loginAgain }, 'Log in again')
    ),
    el('h3', {}, 'JWT header'),
    el('pre', {}, JSON.stringify(header, null, 2)),
    el('h3', {}, 'JWT payload'),
    el('pre', {}, JSON.stringify(payload, null, 2)),
  ]
}

function render() {
  const accountId = readAccountId()
  const credentials = readCredentials()
  const children = [instanceLine(), el('h2', {}, credentials ? 'Logged in' : 'OAuth web demo')]
  if (notice) {
    children.push(el('p', {}, el('strong', {}, notice)))
  }
  if (!accountId) {
    children.push(accountForm())
  } else if (credentials) {
    children.push(accountLine(accountId), ...loggedInView(credentials, accountId))
  } else {
    // If this id is not registered yet, "Log in" shows the invalid_client failure.
    const onclick = () => runAction(() => startLogin(clientIdFor(accountId)))
    children.push(
      accountLine(accountId),
      manifestBox(),
      el('button', { onclick, style: 'font-size: 1.2em; padding: 0.5em 1em;' }, 'Log in')
    )
  }
  root.replaceChildren(...children)
}

// Another tab changed the tokens or the account. Show the new state.
window.addEventListener('storage', (event) => {
  if (event.key === null || event.key === CREDENTIALS_KEY || event.key === ACCOUNT_KEY) {
    notice = 'Another tab changed the login of this browser.'
    render()
  }
})

if (window.location.pathname === '/callback') {
  runAction(finishLogin)
} else {
  render()
}
