# JoyHeart photo processor

This is a separate Node.js service used by the website's authenticated photo-upload API. It receives image bytes, validates and decodes the image, re-encodes it as WebP, and returns the normalized image and integrity metadata. It does not connect to Supabase or store photos.

## Runtime

- Node.js 22
- Sharp/libvips for JPEG, PNG and WebP decoding and WebP encoding
- Docker deployment supported

Sharp requires a Node-API-compatible runtime and platform-specific binaries. Use the included Debian-based Node image rather than a Cloudflare Worker runtime.

## Endpoints

- `GET /health` — liveness check; returns no secrets or user data.
- `POST /v1/normalize` — accepts raw image bytes as `application/octet-stream`.

The processing endpoint requires:
- `PHOTO_PROCESSOR_SHARED_SECRET`: at least 32 random bytes, configured only as a server-side secret.
- `X-Photo-Timestamp`: Unix timestamp in seconds or milliseconds.
- `X-Photo-Nonce`: a fresh cryptographically random value of 32–128 hexadecimal characters for every request.
- `X-Photo-Signature`: HMAC-SHA256 over the timestamp, nonce and raw request bytes, using the shared secret.

Requests older than five minutes are rejected. Nonces are tracked in a bounded in-memory replay cache for five minutes, and duplicate signed requests are rejected. The service limits simultaneous image conversions to two and returns HTTP 429 when busy. The response is a WebP binary with dimensions, source MIME type, sizes and SHA-256 in response headers. Never expose the shared secret in browser code or `NEXT_PUBLIC_*` variables.

## Image safety

The service caps uploads at 5 MB, accepts only JPEG/PNG/WebP, rejects multi-page/animated images, limits images to 6 megapixels and 8192 pixels per side, auto-orients images, and re-encodes to WebP. It does not log image data, filenames, account identifiers or request signatures.

## Local development

```sh
npm install
PHOTO_PROCESSOR_SHARED_SECRET="$(openssl rand -hex 32)" npm start
```

Health check:

```sh
curl http://localhost:8080/health
```

Run tests with `npm test`.

## Website integration and deployment requirements

The website upload route calls `PHOTO_PROCESSOR_URL` at `/v1/normalize` and signs each request with `PHOTO_PROCESSOR_SHARED_SECRET`. For uploads to work in a deployed environment, deploy this container as a private HTTPS service and configure both variables in the website's server-side runtime environment. Configure the same high-entropy secret in the processor service. Do not add the secret to client-side variables, logs, source code, or this repository.

The processor must be reachable from the website server, accept HTTPS requests, and expose `/health` for an operational check. Keep request body limits and service concurrency limits enabled. The in-memory replay cache is per process; if running multiple replicas, use a shared replay store or route signed requests consistently to one replica before increasing replica count.

The GitHub workflow validates service tests and builds the Docker image. It does not deploy the container. Deployment, setting production secrets, and changing production service configuration require a separate approved release step.

The website continues to enforce verified-account authentication, profile permission checks, the five-photo limit, private Supabase storage, metadata registration and staff moderation.
