import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { proxySessionDecision, sessionIsVerified } from "./app/lib/auth/session-gate";

const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
};

function withPrivateHeaders(response: NextResponse) {
  Object.entries(PRIVATE_HEADERS).forEach(([name, value]) => response.headers.set(name, value));
  return response;
}

function denyUnverifiedSession(request: NextRequest, response: NextResponse, decision: "login" | "unauthorized") {
  if (decision === "unauthorized") {
    const denied = NextResponse.json({ error: "Sign in is required." }, { status: 401 });
    response.cookies.getAll().forEach((cookie) => denied.cookies.set(cookie));
    return withPrivateHeaders(denied);
  }

  const destination = new URL("/login", request.url);
  destination.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search);
  const redirect = NextResponse.redirect(destination);
  response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
  return withPrivateHeaders(redirect);
}

export async function proxy(request: NextRequest) {
  let response = withPrivateHeaders(NextResponse.next({ request }));

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  let claims: { sub?: string } | null = null;
  let verificationFailed = !url || !key;

  if (url && key) {
    try {
      const supabase = createServerClient(url, key, {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll(cookiesToSet, headers) {
            cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
            response = withPrivateHeaders(NextResponse.next({ request }));
            cookiesToSet.forEach(({ name, value, options }) => {
              response.cookies.set(name, value, options);
            });
            Object.entries(headers ?? {}).forEach(([name, value]) => response.headers.set(name, value));
          },
        },
      });

      // Verify claims with Supabase rather than trusting decoded cookie contents.
      const result = await supabase.auth.getClaims();
      claims = result.data?.claims ?? null;
      verificationFailed = Boolean(result.error);
    } catch {
      // Network, configuration, and token-verification exceptions must not
      // turn into an unhandled proxy failure or accidentally grant access.
      verificationFailed = true;
    }
  }

  const decision = proxySessionDecision(request.nextUrl.pathname, sessionIsVerified(claims, verificationFailed));
  if (decision === "next") return response;
  return denyUnverifiedSession(request, response, decision);
}

export const config = {
  matcher: ["/account/:path*", "/discover/:path*", "/matches/:path*", "/messages/:path*", "/notifications/:path*", "/staff/:path*", "/api/staff/:path*", "/auth/callback", "/reset-password"],
};
