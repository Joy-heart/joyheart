/// <reference lib="deno.ns" />
import { sendPushNotification } from "npm:@mmmike/web-push@1.5.0/send";
import { createClient } from "npm:@supabase/supabase-js@2.119.0";

type PushRequest = { notification_id?: string };

// A member can edit their own subscription row. Never let that row turn the
// service-role sender into an arbitrary HTTP client (SSRF).
const TRUSTED_PUSH_HOSTS = [
  "fcm.googleapis.com",
  "push.services.mozilla.com",
  "notify.windows.com",
  "wns.windows.com",
  "push.apple.com",
];

function isTrustedPushEndpoint(value: string): boolean {
  try {
    const endpoint = new URL(value);
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.port) return false;
    const hostname = endpoint.hostname.toLowerCase().replace(/\.$/, "");
    if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) return false;
    // Reject IPv4/IPv6 literals. Push providers use DNS hostnames.
    if (hostname.startsWith("[") || /^[0-9.]+$/.test(hostname) || hostname.includes(":")) return false;
    return TRUSTED_PUSH_HOSTS.some((host) => hostname === host || hostname.endsWith("." + host));
  } catch {
    return false;
  }
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://joyheart.app",
  "Access-Control-Allow-Headers": "authorization, content-type, x-joyheart-dispatch-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json(405, { error: "Method not allowed." });

  const dispatchSecret = Deno.env.get("JOYHEART_PUSH_DISPATCH_SECRET");
  const suppliedSecret = request.headers.get("x-joyheart-dispatch-secret");
  if (!dispatchSecret || !suppliedSecret || suppliedSecret.length !== dispatchSecret.length) {
    return json(401, { error: "Unauthorized." });
  }
  // Compare every character; do not stop at the first mismatch.
  let secretDifference = 0;
  for (let i = 0; i < dispatchSecret.length; i += 1) {
    secretDifference |= dispatchSecret.charCodeAt(i) ^ suppliedSecret.charCodeAt(i);
  }
  if (secretDifference !== 0) return json(401, { error: "Unauthorized." });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const vapidPublicKey = Deno.env.get("JOYHEART_VAPID_PUBLIC_KEY");
  const vapidPrivateKey = Deno.env.get("JOYHEART_VAPID_PRIVATE_KEY");
  const vapidSubject = Deno.env.get("JOYHEART_VAPID_SUBJECT");
  if (!supabaseUrl || !serviceKey || !vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
    return json(503, { error: "Push sender is not configured." });
  }

  let body: PushRequest;
  try {
    body = await request.json() as PushRequest;
  } catch {
    return json(400, { error: "Invalid JSON." });
  }
  const notificationId = body?.notification_id;
  if (!notificationId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(notificationId)) {
    return json(400, { error: "A valid notification_id is required." });
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: notification, error: notificationError } = await admin
    .from("member_notifications")
    .select("id,recipient_id,actor_id,conversation_id,kind,read_at,call_session_id")
    .eq("id", notificationId)
    .maybeSingle();
  if (notificationError) return json(500, { error: "Could not load notification." });
  if (!notification || !["message", "call"].includes(notification.kind) || notification.read_at) return json(404, { error: "Notification not found." });

  let callType: "audio" | "video" | null = null;
  if (notification.kind === "call") {
    if (!notification.call_session_id) return json(404, { error: "Call notification not found." });
    const { data: call, error: callError } = await admin
      .from("call_sessions")
      .select("id,conversation_id,caller_id,callee_id,call_type,status,created_at")
      .eq("id", notification.call_session_id)
      .maybeSingle();
    if (callError) return json(500, { error: "Could not verify call invitation." });
    if (!call || call.status !== "ringing" || Date.now() - Date.parse(call.created_at) >= 60_000 || call.callee_id !== notification.recipient_id
        || call.caller_id !== notification.actor_id || call.conversation_id !== notification.conversation_id
        || (call.call_type !== "audio" && call.call_type !== "video")) {
      return json(200, { sent: 0, expired: 0, skipped: "call-no-longer-ringing" });
    }
    callType = call.call_type;
  }

  // Re-check current conversation eligibility at delivery time, not only when
  // the notification row was first created.
  const { data: conversation, error: conversationError } = await admin
    .from("conversations")
    .select("match_id")
    .eq("id", notification.conversation_id)
    .maybeSingle();
  if (conversationError) return json(500, { error: "Could not verify conversation." });
  if (!conversation?.match_id) return json(200, { sent: 0, expired: 0, skipped: "conversation-unavailable" });

  const { data: match, error: matchError } = await admin
    .from("profile_matches")
    .select("member_low,member_high,status")
    .eq("id", conversation.match_id)
    .maybeSingle();
  if (matchError) return json(500, { error: "Could not verify match." });
  if (
    !match ||
    match.status !== "active" ||
    ![match.member_low, match.member_high].includes(notification.recipient_id) ||
    !notification.actor_id ||
    ![match.member_low, match.member_high].includes(notification.actor_id) ||
    notification.actor_id === notification.recipient_id
  ) {
    return json(200, { sent: 0, expired: 0, skipped: "match-inactive" });
  }

  const { data: blocks, error: blockError } = await admin
    .from("profile_blocks")
    .select("id")
    .or(`and(blocker_id.eq.${match.member_low},blocked_id.eq.${match.member_high}),and(blocker_id.eq.${match.member_high},blocked_id.eq.${match.member_low})`)
    .limit(1);
  if (blockError) return json(500, { error: "Could not verify safety state." });
  if (blocks?.length) return json(200, { sent: 0, expired: 0, skipped: "blocked" });

  const { data: preferences, error: preferenceError } = await admin
    .from("conversation_member_prefs")
    .select("notifications")
    .eq("user_id", notification.recipient_id)
    .eq("conversation_id", notification.conversation_id)
    .maybeSingle();
  if (preferenceError) return json(500, { error: "Could not verify notification preferences." });
  if (preferences?.notifications === "muted") return json(200, { sent: 0, expired: 0, skipped: "muted" });

  const { data: subscriptions, error: subscriptionError } = await admin
    .from("member_push_subscriptions")
    .select("id,endpoint,p256dh,auth")
    .eq("user_id", notification.recipient_id);
  if (subscriptionError) return json(500, { error: "Could not load device subscriptions." });
  if (!subscriptions?.length) return json(200, { sent: 0, expired: 0 });

  const vapid = { publicKey: vapidPublicKey, privateKey: vapidPrivateKey, subject: vapidSubject };
  const isCall = notification.kind === "call";
  const payload = {
    kind: isCall ? "call" : "message",
    title: isCall ? "Incoming " + callType + " call" : "JoyHeart",
    body: isCall ? "Your match is calling. Open JoyHeart to answer." : "You have a new message.",
    url: "/messages/" + notification.conversation_id,
    tag: (isCall ? "joyheart-call-" : "joyheart-message-") + notification.id,
  };

  let sent = 0;
  let expired = 0;
  let rejected = 0;
  for (const subscription of subscriptions) {
    if (!isTrustedPushEndpoint(subscription.endpoint)) {
      rejected += 1;
      continue;
    }
    try {
      const delivered = await sendPushNotification(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        },
        payload,
        vapid,
      );
      if (delivered) {
        sent += 1;
      } else {
        const { error: deleteError } = await admin
          .from("member_push_subscriptions")
          .delete()
          .eq("id", subscription.id);
        if (!deleteError) expired += 1;
      }
    } catch (error) {
      // Do not log subscription endpoints, payloads, or cryptographic material.
      const message = error instanceof Error ? error.message : "unknown error";
      console.error("JoyHeart push delivery failed", { message: message.slice(0, 160) });
    }
  }

  return json(200, { sent, expired, rejected });
});
