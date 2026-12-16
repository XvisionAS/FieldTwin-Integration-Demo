# OAuth2 web login demo

## Description

A minimal browser-side web client that logs a user in through FieldTwin's
OAuth2 authorization-code + PKCE flow and obtains a JWT for that user —
useful as a reference for building a web app that needs to act as a real,
logged-in FieldTwin user (as opposed to an iframe [integration](../../INTEGRATIONS.md),
which is handed a JWT directly by FieldTwin without a login flow).

`app.js` runs in the browser. It drives the authorization-code + PKCE
exchange and calls FieldTwin directly. It keeps the token pair in the
browser, the same way the FieldTwin login does: `localStorage` key
`credentials`, shape `{ "authenticated": { "token", "refresh_token" } }`.
`server.mjs` only serves the page, `app.js` and the manifest. It holds no
token. The logged-in page lets you test the token against the API, refresh
it, log out, and view/revoke this app's own authorization.

This demonstrates **FieldTwin's implementation** of the OAuth2
authorization-code + PKCE flow. `/oauth/token` requests use
`application/x-www-form-urlencoded` bodies and include `client_id`, per
RFC 6749 §4.1.3, matching a standard public-client token request.

Authorization starts through the FieldTwin login frontend, which then drives
`/oauth/authorize` itself — a client doesn't call that endpoint directly.
`/oauth/authorize` responds with **JSON**, which the login frontend
navigates on the client's behalf, not an HTTP redirect with a `Location`
header.

## What a "client" is

There is no separate OAuth client registry. A client is a **custom tab /
integration** entry on a FieldTwin account (`account.customTabs`) — the same
thing that already powers embedded iframe tabs.

The `client_id` this demo sends is **`<accountId>:<id>`** — the id of the
account the customTab is registered on, then a literal colon, then the
tab's own `id`. A customTab id is only unique within its own account, not
across every account on the cluster, so FieldTwin always requires the
account explicitly rather than guessing it from the id alone. This demo
asks for that account id on its home page (or reads it from `ACCOUNT_ID`,
see below) — register the manifest on that same account. A **Reset
account** button lets you clear it and enter a different one at any time,
no restart needed.

PKCE (`code_challenge`/`code_verifier`, S256) is required for every client
— there's no confidential-client/public-client distinction in the manifest
or customTab schema yet, so every client is treated as a public PKCE
client regardless of how it's registered.

Per RFC 7636 the `code_verifier` must be 43-128 characters from
`A-Z a-z 0-9 - . _ ~`, and the `code_challenge` its unpadded base64url SHA-256
(exactly 43 characters); FieldTwin rejects anything else. This demo uses 32
random bytes as base64url for the verifier, which meets both rules.

## Requirements

- **Node 26** — use Node 26.13.0 as pinned in the repository's `.node-version`.
- **A FieldTwin backend that serves the `/oauth/authorize`, `/oauth/token`
  and `/oauth/authorizations` routes.** These are newer than the rest of
  this repo; if you're pointed at an older/deployed FieldTwin instance and
  login fails immediately, check with the FieldTwin team on whether that
  instance has been upgraded to include them. Older versions of these
  routes also issued a new `refresh_token` on every refresh; the demo works
  with either behaviour.
- The default `LOGIN_URL`/`BACKEND_URL` (`*.lvh.me`) assume a local FieldTwin
  development stack, where `lvh.me` and subdomains resolve to `127.0.0.1`.
  Against a deployed instance, set both to that instance's actual frontend
  and backend URLs (see [Environment variables](#environment-variables)) —
  e.g. `LOGIN_URL=https://app.example.com/login BACKEND_URL=https://api.example.com`.

## Installation

1. Clone this code repository or download it from:  
   https://github.com/XvisionAS/FieldTwin-Integration-Demo/archive/refs/heads/master.zip
   and extract the zip contents
2. Install [NodeJS](https://nodejs.org/en/)
3. Open a Command Prompt or Terminal [help](https://www.lifewire.com/how-to-open-command-prompt-2618089)
4. Change into this directory
   ```
   cd <path to cloned repository or extracted zip>
   cd oauth/web-demo
   ```

No `npm install` is needed — the script only uses Node's built-in modules.

## Usage

```
node server.mjs
```

This starts a server on `http://localhost:5555` (configurable, see below)
and prints the manifest URL it's serving at `/manifest`. Unlike the CLI
demo, everything else happens in the browser, not the terminal.

1. Open `http://localhost:5555/` in a browser. If `ACCOUNT_ID` wasn't set
   (see below), the page opens on a form asking for the FieldTwin account
   id you're going to register this demo's customTab on — enter it and
   click **Continue**.
2. Register the demo as a client on that **same account** — either:
   - copy the manifest URL shown on the page into the admin UI's "add
     integration by manifest URL" field. The browser fetches it directly, so
     this always works for a demo running on your own machine; or
   - `PUT` it to `/API/v1.10/:accountId/integrations/manifest` as
     `{ "url": "<manifest URL>" }`. **This only works if the FieldTwin
     backend itself can reach that URL** — the endpoint fetches it
     server-side. Since the manifest URL defaults to
     `http://localhost:<PORT>/manifest`, "localhost" here means the
     *backend's* localhost, which is only this demo's machine when the
     backend also runs locally (e.g. a local dev stack). Against a
     deployed/remote backend this will fail; use the Admin UI method above
     instead, or serve the manifest somewhere the backend can reach; or
   - register a custom tab by hand (Admin UI → Integrations → create a tab,
     add redirect URI `http://localhost:5555/callback`) — see the fields
     table below.
3. Click **Log in**. No restart is needed once the client is registered —
   the demo combines the manifest's own `id` with the account id you gave
   into `client_id` automatically. If you registered it on a *different*
   account than you entered, click **Reset account** (shown next to the
   account id on every page) and enter the correct one — no restart needed
   either way.
4. After approving the consent screen you land on a logged-in page showing
   the decoded JWT, when the login ends ("Login valid until", the
   `refresh_token`'s expiry), this app's own authorization with its live
   logins (this login is marked "(this login)", and a revoke button ends
   every login of the app), and buttons to test/refresh the token or log
   out. **Refresh** gets a new `access_token` only and keeps reusing the same
   `refresh_token` — see [Token lifetimes](#token-lifetimes). To see the raw
   tokens, open the browser developer tools, Application, Local Storage,
   `http://localhost:5555`, key `credentials`.
5. **Log out** ends this login on FieldTwin. The demo sends its
   `refresh_token` to `POST /oauth/revoke` (RFC 7009). The access token and
   the refresh token of this login stop working. The demo then removes
   `credentials` from `localStorage`. Other logins of the same user to this
   app stay valid. A `5xx` answer or a network failure ends nothing. The
   demo then keeps the tokens. Log out again later. **Revoke** is
   different: it ends every login of the user to this app.
6. **Log in again** starts a new login. The new token pair replaces the
   current one in this browser. The earlier login stays valid on FieldTwin.
   Connected Apps lists it until it expires or you sign it out there.

All tabs of one browser profile share `credentials`, as with the FieldTwin
login. A login, a refresh or a log out in one tab shows in the other tabs
at once (the `storage` event). The demo serves its pages only on
`http://localhost:<PORT>`, the origin of the redirect URI. A request to
`127.0.0.1` gets a redirect to `localhost`. Each origin has its own
`localStorage`.

Fields relevant to OAuth, if registering by hand instead of by manifest:

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | Combined with the account id (`<accountId>:<id>`) to become `client_id`. Defaults to the manifest's own id (`oauth-demo-client`) unless you set `CLIENT_ID`/`MANIFEST_ID` below. |
| `name` | string | Shown to the user on the consent screen. **Required** by the integration schema. |
| `url` | string | **Required** by the integration schema. Any placeholder URL works for this demo — it's the login/manifest URL that matters for OAuth, not this field. |
| `redirectUris` | string[] | Must exactly match `http://localhost:<PORT>/callback`. |
| `projectAllFromUser` | boolean | Set on the demo's manifest. This is an account-level client with no FieldTwin project of its own, so login mints an account-only token, and only `projectAllFromUser` gives that token the user's projects. `projectWideAccess` alone also passes registration, but the token then reaches no project and `GET /API/v2.0/users/whoami` lists none. |

## Two logins to one app

FieldTwin keeps one session per login. A user can log in to the same app
twice, for example from two devices. Each login gets its own tokens. A new
login does not end an earlier one. Ending one login does not end the other.

The demo keeps its login in the `localStorage` of `http://localhost:5555`.
All tabs and windows of one browser profile share it. Two tabs thus show the
same login. A second login in one tab replaces the tokens of both tabs. The
earlier login stays valid on FieldTwin, but the demo no longer holds its
tokens. To use two logins side by side, use two separate storages: a normal
window and a private window, or two browsers.

1. Start the demo and register it, as in [Usage](#usage).
2. In a normal window, open `http://localhost:5555/` and log in.
3. In a private window, open `http://localhost:5555/` and log in as the same
   FieldTwin user. The private window has no FieldTwin login yet, so sign in
   to FieldTwin again first.
4. In each window, click **Test JWT**. Both logins work.
5. In the first window, click **Refresh**. The first login still works.
6. In FieldTwin, open the user menu and the Connected Apps section. The demo
   app shows two sessions, each with its start time.
7. In the first window, click **Log out**. In the second window, click
   **Test JWT**. The second login still works. Connected Apps now shows one
   session.
8. Log in again in the first window. In Connected Apps, click the sign-out
   button of one session. Click **Test JWT** in each window. The signed-out
   login gets HTTP 401. The other login still works.
9. Click **Revoke** in one window. Click **Test JWT** in each window. Both
   logins get HTTP 401.

Connected Apps shows a label for each session: the redirect origin and the
user agent of the code exchange. Two logins from the same browser get the
same label. Use the start time to tell them apart.

## Environment variables

| Variable | Default | Notes |
| --- | --- | --- |
| `PORT` | `5555` | Port the demo listens on. |
| `LOGIN_URL` | `http://futureon-webapp.lvh.me/login` | Where the authorization request is opened. |
| `BACKEND_URL` | `http://futureon-backend.lvh.me` | Base URL for `/oauth/token` and the resource API calls. |
| `ACCOUNT_ID` | *(asked for on the home page)* | The account the customTab will be registered on. Set this to skip that form (still changeable later via **Reset account**). |
| `MANIFEST_ID` | `oauth-demo-client` | The `id` advertised in the served manifest. |
| `CLIENT_ID` | *(manifest's `id`)* | Override if you registered the custom tab under a different id than the manifest advertises. |

The server prints the FieldTwin login and backend URLs at start. Every page
shows them at the top.

### Output

Nothing is written to disk. The browser keeps the state of the demo:

| Storage | Key | Content |
| --- | --- | --- |
| `localStorage` | `credentials` | The token pair and the `client_id` of the login. |
| `localStorage` | `oauthDemoAccountId` | The account id entered on the home page. |
| `sessionStorage` | `oauthDemoPending` | The PKCE `code_verifier`, the `state` and the `client_id` of a login in progress, in the tab that started it. |

Restarting the server changes nothing in the browser.

## Token lifetimes

- **`access_token`: 1 hour.** Renew it with `POST /oauth/token`
  (`grant_type=refresh_token`). The response carries a new `access_token`
  only — never a new `refresh_token` — so keep reusing the one from the
  login.
- **`refresh_token`: 7 days from the login (the code exchange)**, and never
  renewed. Refreshing more often doesn't extend it; once it expires,
  `/oauth/token` answers `invalid_grant` and the user has to log in (and
  approve) again. The demo shows this as "login valid until". Both
  lifetimes are FieldTwin server defaults and may be configured
  differently on your instance.
- **`/oauth/token` is the only way to renew OAuth access.** FieldTwin's own
  `GET /token/refresh` and `POST /token/generate` refuse an OAuth token, so
  it can't be swapped for a longer-lived or unscoped one.
- **An OAuth token is not a login session.** It can't register a passkey or
  change the user's TOTP second factor — those need the user's own
  interactive login.

## Security notes

- **PKCE is mandatory, for everyone.** Without the matching
  `code_verifier`, a stolen authorization code is useless.
- **`state` is checked**, not just echoed, before the code exchange is
  trusted, and a pending login expires after 5 minutes.
- **The redirect from `/oauth/authorize` is a JSON response** the login
  frontend navigates itself — not an HTTP redirect — so a client shouldn't
  expect a `Location` header on that hop.
- **The tokens are in `localStorage`.** Any script that runs on the demo's
  origin can read them. The FieldTwin login has the same exposure. The demo
  limits it with a `Content-Security-Policy`: only `app.js` of the demo's
  own origin runs, and the page connects only to the FieldTwin backend. The
  page builds its content with DOM text nodes, never with HTML strings from
  data. A real app must keep the same rules: no third-party script, no
  inline script, no HTML from data.
- **Token pairs never appear in a URL.** After the login, `app.js` removes
  the `code` and the `state` from the address bar and from the history. The
  page is served with `Referrer-Policy: no-referrer` and
  `Cache-Control: no-store`.
- **The browser calls FieldTwin directly.** The FieldTwin backend answers
  cross-origin requests, so `app.js` needs no server of its own to hold
  the tokens.
- **Log out ends the login on FieldTwin.** It sends `POST /oauth/revoke`,
  then removes the tokens from `localStorage`. Removing the tokens alone
  would leave the login valid on FieldTwin until its `refresh_token`
  expires, 7 days after the login. A `5xx` answer, for example
  `503 temporarily_unavailable`, ends nothing. A network failure ends
  nothing. In both cases the demo keeps the tokens. Log out again later.
  A refresh that gets a `5xx` answer changes nothing. Refresh again later.
- **The server only binds to `127.0.0.1`**, matching the loopback-client
  model (RFC 8252 §7.3) — it isn't reachable from other devices on the
  network.
- **Revocation is immediate for requests.** Deleting the custom tab, or the user revoking
  the app via `POST /oauth/authorizations/:clientId/revoke` (this ends
  every login of the user to the app), is
  checked on every FieldTwin backend and API request and on every
  refresh — click **Test JWT**
  after revoking from another tab to see it take effect immediately, even
  on an otherwise-unexpired token. The change-feed websocket is the
  exception. It checks the token once, when the feed opens. It does not
  check the login. An access token of an ended login can open a feed until
  the token expires. An open feed stays open after the login ends.
- **"This app's authorization"** reflects only what this integration-scoped
  token can see — the backend restricts it to its own app, not every app
  you've connected. To see or manage everything you've connected, use your
  FieldTwin account's own interactive UI/session.
