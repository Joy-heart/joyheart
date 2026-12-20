# JoyHeart Web Push sender

This function sends a generic push notification for one existing notification row.

## Required server-only secrets

- `JOYHEART_PUSH_DISPATCH_SECRET`: random high-entropy internal dispatch token.
- `JOYHEART_VAPID_PUBLIC_KEY`: VAPID public key matching browser subscription registration.
- `JOYHEART_VAPID_PRIVATE_KEY`: VAPID private key; never put this in client code or Git.
- `JOYHEART_VAPID_SUBJECT`: a mailto: or HTTPS contact URI for the application operator.
- Supabase's server-side `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` environment values.

## Request

POST JSON `{"notification_id":"<uuid>"}` with header `x-joyheart-dispatch-secret: <internal-token>`.

The function looks up the notification itself and derives the recipient and conversation from the database. It never accepts a recipient ID or message preview from the caller. Expired subscriptions (HTTP 404/410) are removed.

## Activation

This function is intentionally not deployed or wired to a database trigger by this PR. Configure the secrets in Supabase Edge Function Secrets, then add a trusted database-to-function dispatch mechanism using Supabase Vault / Database Webhooks. Do not put the dispatch token or VAPID private key in SQL source, browser code, or repository files.
