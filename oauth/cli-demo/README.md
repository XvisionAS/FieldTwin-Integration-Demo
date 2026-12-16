# OAuth2 CLI login demo

## Description

A minimal command-line client that logs a user in through FieldTwin's OAuth2
authorization-code + PKCE flow and obtains a JWT for that user — useful as a
reference for building an external (non-iframe) client that needs to act as a
real, logged-in FieldTwin user, e.g. a CLI tool or a backend service.

`login.mjs` opens the FieldTwin login page in the user's browser, listens on
a loopback port for the redirect, exchanges the returned code for a token
pair, and then offers a small text menu to exercise the token (test it
against the API, refresh it, view/revoke this app's own authorization, or
log in again).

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
asks for the account id interactively before opening the login URL (or
reads it from `ACCOUNT_ID`, see below).

PKCE (`code_challenge`/`code_verifier`, S256) is required for every client
— there's no confidential-client/public-client distinction in the
customTab schema yet, so every client is treated as a public PKCE client
regardless of how it's registered.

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
  and backend URLs (see
  [Environment variables](#environment-variables)) — e.g.
  `LOGIN_URL=https://app.example.com/login BACKEND_URL=https://api.example.com`.

## Installation

1. Clone this code repository or download it from:  
   https://github.com/XvisionAS/FieldTwin-Integration-Demo/archive/refs/heads/master.zip
   and extract the zip contents
2. Install [NodeJS](https://nodejs.org/en/)
3. Open a Command Prompt or Terminal [help](https://www.lifewire.com/how-to-open-command-prompt-2618089)
4. Change into this directory
   ```
   cd <path to cloned repository or extracted zip>
   cd oauth/cli-demo
   ```

No `npm install` is needed — the script only uses Node's built-in modules.

## Register a client

Before running the demo, register a custom tab as an OAuth client on your
FieldTwin account. Pick whichever of these is most convenient — all three
write the same shape into `account.customTabs`:

- **Admin UI**: account → Integrations → create a tab, then add a redirect
  URI of `http://127.0.0.1:*/callback` (the port is a wildcard; scheme,
  host and path/query must match exactly) in the tab's Information panel.
- **API**: `POST /API/v1.9/:accountId/integrations` with a JSON body — see
  fields below.
- **Manifest URL**: see the companion [web-demo](../web-demo/), which serves
  a working manifest you can register from.

Fields relevant to OAuth:

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | Combined with the account id (`<accountId>:<id>`) to become `client_id`. Defaults to `oauth-demo-client` if you don't override `CLIENT_ID` below — register a tab with that id once and you never need to set `CLIENT_ID`. |
| `name` | string | Shown to the user on the consent screen. **Required** by the v1.9 integration schema. |
| `url` | string | **Required** by the v1.9 integration schema when registering via the API. Any placeholder URL works for this demo — it isn't otherwise used by the OAuth flow. |
| `redirectUris` | string[] | `http://127.0.0.1:*/callback` or `http://localhost:*/callback` — only the port is a wildcard. |
| `projectAllFromUser` | boolean | **Set it to `true`.** This demo logs in with no project context, so the token is account-only, and only `projectAllFromUser` gives it the user's projects. `projectWideAccess` alone is accepted at registration, but the resulting token reaches no project. |

## Usage

```
node login.mjs
```

The script first asks for the FieldTwin account id the customTab from
"Register a client" above was created on (skip the prompt by setting
`ACCOUNT_ID`, see below). It then opens the login URL in your default
browser (falls back to printing the URL if it can't be opened
automatically). Once you approve the consent screen, the script prints the
decoded JWT header/payload and when the login ends ("login valid until",
the `refresh_token`'s expiry), and drops into a menu:

```
What next?
  1) Test JWT (GET /API/v2.0/accounts/:accountId)
  2) Refresh access token
  3) View this app's authorization
  4) Revoke this app's authorization
  5) Re-login (e.g. as a different user)
  q) Quit
```

- **Test JWT** makes a real API call with the current access token, so it
  also proves whether the token still works after a revoke.
- **Refresh** exchanges the `refresh_token` for a fresh `access_token`; the
  same `refresh_token` keeps being reused (see
  [Token lifetimes](#token-lifetimes)).
- **View/revoke this app's authorization** call `GET /oauth/authorizations`
  and `POST /oauth/authorizations/:clientId/revoke` — the same self-service
  endpoints a user has for any client they've approved. The backend
  restricts an integration-scoped token to seeing and revoking only its own
  authorization, so this normally shows at most one entry, not every app
  you've connected. The entry lists each live login of the app, with its
  start time and label, and marks this one "(this login)". The revoke
  ends every login of the app — the full list is only available through your
  FieldTwin account's own interactive UI/session.

### Environment variables

| Variable | Default | Notes |
| --- | --- | --- |
| `LOGIN_URL` | `http://futureon-webapp.lvh.me/login` | Where the authorization request is opened. |
| `BACKEND_URL` | `http://futureon-backend.lvh.me` | Base URL for `/oauth/token` and the resource API calls. |
| `ACCOUNT_ID` | *(prompted for)* | The account the customTab is registered on. Set this to skip the interactive prompt. |
| `CLIENT_ID` | `oauth-demo-client` | The customTab's own `id` — override if you registered it under a different id. Combined with `ACCOUNT_ID` to form the actual `client_id` sent to FieldTwin. |

### Output

Nothing is written to disk — the JWT header/payload and each menu action's
result are printed to the console only. Token pairs are held in memory for
the life of the process.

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
