# JoyHeart Web Push sender

This function sends a generic push notification for one existing notification row.

## Runtime and Web Push implementation

The sender uses the pinned `npm:@mmmike/web-push@1.5.0/send` entry point. This package uses the Web Crypto API and Fetch rather than Node's crypto/https compatibility layer, and documents support for Deno and Supabase-style edge runtimes. Its encryption implementation includes a test against the RFC 8291 Appendix A vector. This is a more appropriate runtime fit than the Node-oriented `web-push` package; it still requires successful CI/runtime validation before production activation.

## Required server-only secrets

Configure these in Supabase Edge Function Secrets:

- `JOYHEART_PUSH_DISPATCH_SECRET`: random high-entropy internal dispatch token.
- `JOYHEART_VAPID_PUBLIC_KEY`: VAPID public key matching browser subscription registration.
- `JOYHEART_VAPID_PRIVATE_KEY`: VAPID private key; never put this in client code or Git.
- `JOYHEART_VAPID_SUBJECT`: a mailto: or HTTPS contact URI for the application operator.
- Supabase's server-side `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` environment values.

The function's `verify_jwt` setting is disabled in `supabase/config.toml` because database dispatch uses a dedicated secret header rather than a user JWT. The handler rejects requests without the matching secret.

## Database dispatch

The notification insert trigger calls this function through `pg_net`. Before enabling dispatch, configure these two Vault secrets in the production project (do not put their values in SQL migrations or Git):

- `joyheart_project_url`: the exact Supabase project URL, for example `https://YOUR_PROJECT_REF.supabase.co`.
- `joyheart_push_dispatch_secret`: the same high-entropy value configured as `JOYHEART_PUSH_DISPATCH_SECRET` in Edge Function Secrets.

The dispatch migration creates the `pg_net` extension and trigger. The trigger safely does nothing if either Vault secret is absent.

## Request

POST JSON `{"notification_id":"<uuid>"}` with header `x-joyheart-dispatch-secret: <internal-token>`.

The function looks up the notification itself and derives the recipient and conversation from the database. It never accepts a recipient ID or message preview from the caller. Subscriptions reported as gone by the Web Push service are removed.

## Activation safeguards

- Keep the pinned Web Crypto-based dependency and require CI/runtime validation before production use.
- Configure VAPID keys and the dispatch secret only in Supabase Edge Function Secrets.
- Configure the project URL and dispatch secret in Vault.
- Apply the database migrations only after explicit production approval.
- Do not put the dispatch token, VAPID private key, or Supabase secret/service-role key in SQL source, browser code, or repository files.
