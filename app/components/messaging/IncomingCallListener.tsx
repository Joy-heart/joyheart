"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

type IncomingCall = {
  id: string;
  conversation_id: string;
  caller_id: string;
  callee_id: string;
  call_type: "audio" | "video";
  status: "ringing" | "active";
  caller_name: string;
};

export default function IncomingCallListener() {
  const pathname = usePathname();
  const router = useRouter();
  const [call, setCall] = useState<IncomingCall | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/calls/incoming", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) {
        if (response.status === 401) setCall(null);
        return;
      }
      const payload = await response.json() as { call?: IncomingCall | null };
      const nextCall = payload.call ?? null;
      setCall(nextCall && pathname !== "/messages/" + nextCall.conversation_id ? nextCall : null);
      if (!nextCall || pathname === "/messages/" + nextCall.conversation_id) setNotice("");
    } catch {
      // A temporary network interruption must not break the rest of the member page.
    }
  }, [pathname]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 2500);
    return () => clearInterval(timer);
  }, [refresh]);

  async function transition(status: "active" | "rejected") {
    if (!call || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch("/api/calls/" + encodeURIComponent(call.id), {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const payload = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(payload?.error || "The call could not be updated.");
      if (status === "active") {
        router.push("/messages/" + encodeURIComponent(call.conversation_id));
      } else {
        setCall(null);
        setNotice("Call declined.");
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The call could not be updated.");
      void refresh();
    } finally {
      setBusy(false);
    }
  }

  if (!call || pathname === "/messages/" + call.conversation_id) return null;

  return (
    <aside className="joyheart-incoming-call" role="dialog" aria-label="Incoming JoyHeart call" aria-live="assertive">
      <div className="joyheart-incoming-call-mark" aria-hidden="true">{call.call_type === "video" ? "▣" : "☎"}</div>
      <div className="joyheart-incoming-call-copy">
        <strong>{call.status === "ringing" ? call.caller_name + " is calling" : "Call in progress"}</strong>
        <span>{call.status === "ringing" ? (call.call_type === "video" ? "Incoming video call" : "Incoming audio call") : "Open the conversation to rejoin."}</span>
        {notice ? <span role="status">{notice}</span> : null}
      </div>
      {call.status === "ringing" ? (
        <div className="joyheart-incoming-call-actions">
          <button type="button" className="joyheart-call-decline" disabled={busy} onClick={() => void transition("rejected")}>Decline</button>
          <button type="button" className="joyheart-call-answer" disabled={busy} onClick={() => void transition("active")}>{busy ? "Connecting…" : "Answer"}</button>
        </div>
      ) : (
        <button type="button" className="joyheart-call-answer" onClick={() => router.push("/messages/" + encodeURIComponent(call.conversation_id))}>Open call</button>
      )}
    </aside>
  );
}
