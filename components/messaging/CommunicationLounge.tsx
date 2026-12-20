"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/app/lib/supabase/client";

type VoiceNote = { id: string; sender_id: string; mime_type: string; duration_ms: number; created_at: string };

type Round = {
  id: string;
  mode: "quick_spark" | "deep_dive";
  prompt_id: string | null;
  status: "answering" | "revealed" | "skipped" | "exited";
  created_at: string;
};
type CallPermission = "none" | "audio" | "video";
type Prompt = { id: string; title: string; question: string; explanation: string | null; follow_up: string | null };
type RoundState = {
  round_id: string;
  mode: "quick_spark" | "deep_dive";
  prompt_id: string | null;
  status: string;
  own_response: string | null;
  own_submitted_at: string | null;
  partner_response: string | null;
  partner_submitted_at: string | null;
};

export default function CommunicationLounge({ conversationId, closed }: { conversationId: string; closed: boolean }) {
  const [mode, setMode] = useState<"quick_spark" | "deep_dive">("quick_spark");
  const [round, setRound] = useState<Round | null>(null);
  const [roundState, setRoundState] = useState<RoundState | null>(null);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [response, setResponse] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [myCallPermission, setMyCallPermission] = useState<CallPermission>("none");
  const [partnerCallPermission, setPartnerCallPermission] = useState<CallPermission>("none");
  const [permissionBusy, setPermissionBusy] = useState(false);
  const [voiceNotes, setVoiceNotes] = useState<VoiceNote[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [voiceBusy, setVoiceBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.from("prompt_rounds")
      .select("id,mode,prompt_id,status,created_at")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (error) { setNotice("Prompt activities are temporarily unavailable."); return; }
    const next = data as Round | null;
    setRound(next);
    if (!next) { setRoundState(null); setPrompt(null); return; }
    if (next.prompt_id) {
      const { data: promptData } = await supabase.from("opening_prompts")
        .select("id,title,question,explanation,follow_up")
        .eq("id", next.prompt_id).eq("is_active", true).maybeSingle();
      setPrompt((promptData as Prompt | null) ?? null);
    } else {
      setPrompt(null);
    }
    const { data: stateRows, error: stateError } = await supabase.rpc("joyheart_get_prompt_round_state", { p_round_id: next.id });
    const state = Array.isArray(stateRows) ? stateRows[0] : stateRows;
    if (stateError || !state) { setRoundState(null); return; }
    setRoundState(state as RoundState);
    if (state.own_response) setResponse(String(state.own_response));
  }, [conversationId]);

  const refreshVoiceNotes = useCallback(async () => {
    if (!supabase) return;
    const { data: userData } = await supabase.auth.getUser();
    setCurrentUserId(userData.user?.id ?? null);
    const { data, error } = await supabase.from("conversation_voice_notes")
      .select("id,sender_id,mime_type,duration_ms,created_at")
      .eq("conversation_id", conversationId)
      .is("deleted_at", null)
      .eq("upload_complete", true)
      .order("created_at", { ascending: true });
    if (error) { setNotice("Voice notes are temporarily unavailable."); return; }
    setVoiceNotes((data ?? []) as VoiceNote[]);
  }, [conversationId]);

  const refreshCallPermissions = useCallback(async () => {
    if (!supabase) return;
    const { data: userData } = await supabase.auth.getUser();
    const userId = userData.user?.id;
    if (!userId) return;
    const { data, error } = await supabase.from("conversation_call_permissions")
      .select("user_id,permission").eq("conversation_id", conversationId);
    if (error) return;
    const rows = (data ?? []) as Array<{ user_id: string; permission: CallPermission }>;
    setMyCallPermission(rows.find((row) => row.user_id === userId)?.permission ?? "none");
    setPartnerCallPermission(rows.find((row) => row.user_id !== userId)?.permission ?? "none");
  }, [conversationId]);

  async function updateCallPermission(permission: CallPermission) {
    if (!supabase || closed || permissionBusy) return;
    setPermissionBusy(true);
    setNotice("");
    const { error } = await supabase.rpc("joyheart_set_call_permission", {
      p_conversation_id: conversationId, p_permission: permission,
    });
    setPermissionBusy(false);
    if (error) { setNotice("Your call preference could not be updated. Please try again."); return; }
    setMyCallPermission(permission);
    await refreshCallPermissions();
    setNotice(permission === "none" ? "You withdrew call permission." : "Your call preference was saved. Calls are still not enabled.");
  }

  useEffect(() => {
    void refresh();
    void refreshCallPermissions();
    void refreshVoiceNotes();
    if (!supabase) return;
    const channel = supabase.channel("joyheart-prompt-round-" + conversationId + (round?.id ? "-" + round.id : ""))
      .on("postgres_changes", { event: "*", schema: "public", table: "prompt_rounds", filter: "conversation_id=eq." + conversationId }, () => { void refresh(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "conversation_call_permissions", filter: "conversation_id=eq." + conversationId }, () => { void refreshCallPermissions(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "conversation_voice_notes", filter: "conversation_id=eq." + conversationId }, () => { void refreshVoiceNotes(); });
    if (round?.id) {
      channel.on("postgres_changes", { event: "*", schema: "public", table: "prompt_responses", filter: "round_id=eq." + round.id }, () => { void refresh(); });
    }
    channel.subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [conversationId, refresh, refreshCallPermissions, refreshVoiceNotes, round?.id]);

  async function uploadVoiceNote(file: File) {
    if (closed || voiceBusy) return;
    setVoiceBusy(true); setNotice("");
    try {
      const form = new FormData();
      form.set("conversationId", conversationId);
      form.set("audio", file);
      const result = await fetch("/api/conversation-media/voice-notes", {
        method: "POST", body: form, credentials: "same-origin",
      });
      if (!result.ok) {
        const payload = await result.json().catch(() => null) as { error?: string } | null;
        throw new Error(payload?.error || "Voice note upload failed.");
      }
      await refreshVoiceNotes();
      setNotice("Your voice note was sent privately.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The voice note could not be uploaded.");
    } finally {
      setVoiceBusy(false);
    }
  }

  async function deleteVoiceNote(id: string) {
    if (closed || voiceBusy) return;
    setVoiceBusy(true); setNotice("");
    try {
      const result = await fetch("/api/conversation-media/voice-notes/" + encodeURIComponent(id), {
        method: "DELETE", credentials: "same-origin",
      });
      if (!result.ok) throw new Error("The voice note could not be removed.");
      await refreshVoiceNotes();
      setNotice("Your voice note was removed.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The voice note could not be removed.");
    } finally {
      setVoiceBusy(false);
    }
  }

  async function startRound() {
    if (!supabase || closed || busy) return;
    setBusy(true); setNotice("");
    const { data: prompts, error: promptError } = await supabase.from("opening_prompts")
      .select("id,title,question,explanation,follow_up")
      .eq("mode", mode).eq("is_active", true);
    if (promptError || !prompts?.length) {
      setBusy(false);
      setNotice("No prompts are available in this mode yet.");
      return;
    }
    const chosenPrompt = prompts[Math.floor(Math.random() * prompts.length)] as Prompt;
    const { data, error } = await supabase.rpc("joyheart_begin_prompt_round", {
      p_conversation_id: conversationId, p_mode: mode, p_prompt_id: chosenPrompt.id,
    });
    setBusy(false);
    if (error || !data) { setNotice("We could not start this prompt. Please try again."); return; }
    setResponse(""); await refresh();
  }

  async function saveResponse(submit: boolean) {
    if (!supabase || !round || closed || busy || !response.trim()) return;
    setBusy(true); setNotice("");
    const { error } = await supabase.rpc("joyheart_submit_prompt_response", {
      p_round_id: round.id, p_response: response.trim(), p_submit: submit,
    });
    setBusy(false);
    if (error) { setNotice("Your response could not be saved. It may already be submitted."); return; }
    await refresh();
    setNotice(submit ? "Your answer is submitted. The reveal opens when both people submit." : "Your draft is saved privately.");
  }

  const submitted = Boolean(roundState?.own_submitted_at);
  const revealed = roundState?.status === "revealed" && Boolean(roundState?.partner_submitted_at);
  return <section className="communication-lounge" aria-label="Communication lounge">
    <div className="communication-lounge-heading">
      <div><span className="communication-eyebrow">JOYHEART CONNECTION</span><h2>Choose how to connect</h2></div>
      <span className="communication-private">Private to this match</span>
    </div>
    <div className="communication-mode-tabs" role="group" aria-label="Prompt mode">
      <button type="button" className={mode === "quick_spark" ? "active" : ""} aria-pressed={mode === "quick_spark"} onClick={() => setMode("quick_spark")}>Quick Spark</button>
      <button type="button" className={mode === "deep_dive" ? "active" : ""} aria-pressed={mode === "deep_dive"} onClick={() => setMode("deep_dive")}>Deep Dive</button>
    </div>
    <p className="communication-mode-copy">{mode === "quick_spark" ? "A light question to make starting easy." : "A thoughtful question for a deeper connection."}</p>
    {!round || round.status !== "answering" ? <div className="communication-start">
      <p>{round?.status === "revealed" ? "Your last round is complete. Start another when you are ready." : "Start a two-step prompt. Your answer stays private until both people submit."}</p>
      <button type="button" className="member-action" onClick={() => void startRound()} disabled={closed || busy}>{busy ? "Starting…" : "Start a prompt"}</button>
    </div> : <div className="communication-prompt-card">
      <span className="communication-prompt-label">{round.mode === "quick_spark" ? "QUICK SPARK" : "DEEP DIVE"} · TWO-STEP REVEAL</span>
      <h3>{prompt?.question ?? "This prompt is unavailable. Please start another."}</h3>
      {prompt?.explanation ? <p>{prompt.explanation}</p> : null}
      {prompt?.follow_up ? <p className="communication-mode-copy">{prompt.follow_up}</p> : null}
      {revealed ? <div className="communication-reveal">
        <p className="communication-reveal-title">You both shared. The answers are revealed.</p>
        <div><strong>Your answer</strong><p>{roundState?.own_response}</p></div>
        <div><strong>Their answer</strong><p>{roundState?.partner_response}</p></div>
      </div> : <div className="communication-answer">
        <label htmlFor="communication-answer">Your answer</label>
        <textarea id="communication-answer" value={response} maxLength={2000} disabled={closed || submitted || busy} onChange={(event) => setResponse(event.target.value)} placeholder="Share only what feels comfortable…" />
        {submitted ? <p className="communication-waiting" role="status">Submitted privately. Waiting for the other person to submit.</p> : <div className="communication-actions">
          <button type="button" className="member-action secondary" disabled={busy || closed || !response.trim()} onClick={() => void saveResponse(false)}>Save draft</button>
          <button type="button" className="member-action" disabled={busy || closed || !response.trim()} onClick={() => void saveResponse(true)}>Submit answer</button>
        </div>}
      </div>}
    </div>}
    <div className="communication-coming communication-voice-notes">
      <div>
        <strong>Private voice notes</strong>
        <span>Send a short audio message. Only active members of this match can play it.</span>
        <label className="member-action secondary" htmlFor="communication-voice-file">
          {voiceBusy ? "Working…" : "Choose audio"}
        </label>
        <input
          id="communication-voice-file"
          type="file"
          accept="audio/webm,audio/mp4,audio/ogg,.webm,.m4a,.ogg"
          disabled={closed || voiceBusy}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void uploadVoiceNote(file);
          }}
        />
        {voiceNotes.length ? <ul className="communication-voice-list">
          {voiceNotes.map((note) => <li key={note.id}>
            <div>
              <span>{"Voice note"} · {Math.ceil(note.duration_ms / 1000)} sec</span>
              <audio controls preload="none" src={"/api/conversation-media/voice-notes/" + encodeURIComponent(note.id)} />
            </div>
            {note.sender_id === currentUserId ? <button type="button" className="member-action secondary" disabled={closed || voiceBusy} onClick={() => void deleteVoiceNote(note.id)}>Remove</button> : null}
          </li>)}
        </ul> : <span>No voice notes yet.</span>}
      </div>
      <span className="communication-disabled">Private</span>
    </div>
    <div className="communication-coming">
      <div>
        <strong>Call permission</strong>
        <span>Your choice: {myCallPermission}. Their choice: {partnerCallPermission}.</span>
        <span>You can withdraw or reduce permission at any time. Video requires first enabling audio.</span>
        <div className="communication-actions" role="group" aria-label="Set call permission">
          <button type="button" className="member-action secondary" disabled={closed || permissionBusy || myCallPermission === "none"} onClick={() => void updateCallPermission("none")}>Withdraw</button>
          <button type="button" className="member-action secondary" disabled={closed || permissionBusy || myCallPermission === "audio"} onClick={() => void updateCallPermission("audio")}>Allow audio</button>
          <button type="button" className="member-action secondary" disabled={closed || permissionBusy || myCallPermission !== "audio"} onClick={() => void updateCallPermission("video")}>Allow video</button>
        </div>
      </div>
      <span className="communication-disabled">Calls not enabled</span>
    </div>
    <div className="communication-coming">
      <div><strong>Audio and video calls</strong><span>Calls require mutual permission and secure call services.</span></div>
      <span className="communication-disabled">Not enabled</span>
    </div>
    {notice ? <p className="communication-notice" role="status">{notice}</p> : null}
    {closed ? <p className="communication-notice" role="status">This conversation is closed. New activities are disabled.</p> : null}
  </section>;
}
