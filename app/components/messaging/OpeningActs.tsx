"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/app/lib/supabase/client";
import { answerLimit, canOfferReveal, displayAnswer, followUpSuggestions, type OpeningMode, type OpeningStatus } from "@/app/lib/messaging/opening-acts";

type Prompt = { id: string; category: string; mode: OpeningMode; title: string; question: string; explanation: string | null; follow_up: string | null };
type Session = {
  id: string;
  mode: OpeningMode;
  status: OpeningStatus;
  created_at: string;
  revealed_at: string | null;
  mine_submitted: boolean;
  partner_submitted: boolean;
  my_answer: string | null;
  partner_answer: string | null;
  prompt: Prompt | null;
};

const CATEGORIES = ["personality", "lifestyle", "interests", "values", "communication", "family", "future", "romance", "growth", "compatibility"];

function asSession(value: unknown): Session | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Session;
  if (typeof row.id !== "string" || typeof row.mode !== "string" || typeof row.status !== "string") return null;
  return { ...row, partner_answer: row.revealed_at ? row.partner_answer : null };
}

export default function OpeningActs({ conversationId, otherName, onDraft, onClose }: { conversationId: string; otherName: string; onDraft: (text: string) => void; onClose: () => void }) {
  const [ready, setReady] = useState<"checking" | "open" | "missing">("checking");
  const [sessions, setSessions] = useState<Session[]>([]);
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [category, setCategory] = useState("all");
  const [draft, setDraft] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [spotlight, setSpotlight] = useState<string | null>(null);

  async function loadState(first: boolean) {
    if (!supabase) return first ? "missing" as const : "open" as const;
    const { data, error } = await supabase.rpc("joyheart_opening_state", { p_conversation_id: conversationId });
    if (error) {
      if (!first) setNotice("Opening Acts could not refresh. Your messages are unaffected.");
      return first ? "missing" as const : "open" as const;
    }
    const rows = Array.isArray(data) ? data.map(asSession).filter((row): row is Session => row !== null) : [];
    setSessions(rows);
    return "open" as const;
  }

  useEffect(() => {
    let cancelled = false;
    void loadState(true).then((next) => { if (!cancelled) setReady(next); });
    const timer = setInterval(() => { void loadState(false); }, 8000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [conversationId]);

  const current = sessions.find((session) => session.status === "choosing" || session.status === "answering") ?? null;
  const revealed = sessions.find((session) => session.id === spotlight && session.status === "revealed") ?? null;
  const history = sessions.filter((session) => session.status === "revealed" || session.status === "skipped" || session.status === "exited");
  const shownPrompts = prompts.filter((prompt) => prompt.mode === current?.mode && (category === "all" || prompt.category === category)).slice(0, 12);
  const mine = current ? displayAnswer(current, "mine") : null;
  const answerText = draft ?? mine ?? "";

  useEffect(() => { setDraft(null); }, [current?.id]);

  async function loadPrompts(mode: OpeningMode) {
    if (!supabase) return;
    const { data, error } = await supabase.from("opening_prompts").select("id,category,mode,title,question,explanation,follow_up").eq("is_active", true).eq("mode", mode).order("sort_order").limit(24);
    if (!error && data) setPrompts(data as Prompt[]);
  }

  useEffect(() => {
    const mode = current?.mode ?? revealed?.mode;
    if (mode) void loadPrompts(mode);
  }, [current?.id, current?.mode, revealed?.id, revealed?.mode]);

  async function begin(mode: OpeningMode) {
    if (!supabase) return;
    if (current && !window.confirm("Start a different opening? Unrevealed answers stay private and this session is set aside.")) return;
    setBusy(true);
    setNotice("");
    const { error } = await supabase.rpc("joyheart_begin_opening", { p_conversation_id: conversationId, p_mode: mode });
    setBusy(false);
    if (error) setNotice("An opening could not be started. The match may no longer be active.");
    else { setSpotlight(null); setDraft(null); await loadState(false); }
  }

  async function choose(promptId: string) {
    if (!supabase || !current) return;
    setBusy(true);
    const { error } = await supabase.rpc("joyheart_choose_opening_prompt", { p_opening_id: current.id, p_prompt_id: promptId });
    setBusy(false);
    if (error) setNotice("That prompt could not be chosen.");
    else { setDraft(null); await loadState(false); }
  }

  async function save(submit: boolean) {
    if (!supabase || !current) return;
    const body = answerText.trim();
    if (!body) { setNotice("Write an answer before saving it."); return; }
    if (submit && !window.confirm("Submit this answer? You can still edit it until both answers are revealed. It is not sent as a message.")) return;
    setBusy(true);
    const { error } = await supabase.rpc("joyheart_save_opening_answer", { p_opening_id: current.id, p_body: body, p_submit: submit });
    setBusy(false);
    if (error) setNotice(submit ? "The answer could not be submitted. Check the length and try again." : "The draft could not be saved.");
    else { setDraft(null); setNotice(submit ? "Your answer is private until you both reveal." : "Draft saved privately."); await loadState(false); }
  }

  async function reveal() {
    if (!supabase || !current || !canOfferReveal(current)) return;
    setBusy(true);
    const { error } = await supabase.rpc("joyheart_reveal_opening", { p_opening_id: current.id });
    setBusy(false);
    if (error) setNotice("The reveal is not ready. Both answers need to be submitted, and the match must still be open.");
    else { setSpotlight(current.id); setNotice(""); await loadState(false); }
  }

  async function closeOpening(kind: "skip" | "exit") {
    if (!supabase || !current) return;
    const leaving = kind === "exit";
    if (!window.confirm(leaving ? "Leave this opening? Unrevealed answers stay private." : "Skip this opening? Unrevealed answers stay private.")) return;
    setBusy(true);
    const { error } = await supabase.rpc(leaving ? "joyheart_exit_opening" : "joyheart_skip_opening", { p_opening_id: current.id });
    setBusy(false);
    if (error) setNotice("This opening could not be closed.");
    else if (leaving) onClose();
    else await loadState(false);
  }

  if (ready === "checking") return <section className="opening-acts" aria-busy="true"><p>Preparing Opening Acts…</p></section>;
  if (ready === "missing") return <section className="opening-acts"><p>Opening Acts is not available in this conversation yet. You can keep messaging as usual.</p></section>;

  const suggestions = revealed?.prompt ? followUpSuggestions(prompts, { ...revealed.prompt, mode: revealed.mode, follow_up: revealed.prompt.follow_up }) : [];
  const revealedMine = revealed ? displayAnswer(revealed, "mine") : null;
  const revealedPartner = revealed ? displayAnswer(revealed, "partner") : null;

  return <section className="opening-acts" aria-label="Guided Opening Acts">
    <div className="opening-intro">
      <p className="opening-kicker">Guided Opening Acts</p>
      <h2>Take a turn getting to know {otherName}.</h2>
      <p>Answers stay private until you have both submitted and the reveal is confirmed. Nothing here is sent as a message.</p>
    </div>
    {notice ? <p className="member-alert" role="status">{notice}</p> : null}
    {!current && !revealed ? <div className="opening-choice">
      <button type="button" className="member-action" disabled={busy} onClick={() => void begin("quick_spark")}>Quick Spark<span>A short, light exchange. A sentence or two.</span></button>
      <button type="button" className="member-action secondary" disabled={busy} onClick={() => void begin("deep_dive")}>Deep Dive<span>A slower conversation, still at your pace.</span></button>
    </div> : null}
    {current?.status === "choosing" ? <div className="opening-pick">
      <p className="opening-kicker">{current.mode === "quick_spark" ? "Quick Spark" : "Deep Dive"}</p>
      <div className="opening-categories" role="tablist" aria-label="Prompt categories">
        <button type="button" aria-pressed={category === "all"} onClick={() => setCategory("all")}>All</button>
        {CATEGORIES.map((item) => <button type="button" key={item} aria-pressed={category === item} onClick={() => setCategory(item)}>{item}</button>)}
      </div>
      {shownPrompts.length === 0 ? <p>No prompts in this category yet. <button type="button" className="member-action secondary" disabled={busy} onClick={() => void loadPrompts(current.mode)}>Show prompts</button></p> : null}
      <div className="opening-catalogue">{shownPrompts.map((prompt) => <article key={prompt.id}><h3>{prompt.title}</h3><p>{prompt.question}</p>{prompt.explanation ? <p className="opening-note">{prompt.explanation}</p> : null}<button type="button" className="member-action" disabled={busy} onClick={() => void choose(prompt.id)}>Use this prompt</button></article>)}</div>
    </div> : null}
    {current?.status === "answering" && current.prompt ? <div className="opening-write">
      <p className="opening-kicker">{current.mode === "quick_spark" ? "Quick Spark" : "Deep Dive"} · {current.prompt.category}</p>
      <h3>{current.prompt.title}</h3>
      <p>{current.prompt.question}</p>
      {current.prompt.explanation ? <p className="opening-note">{current.prompt.explanation}</p> : null}
      <p className="opening-status" role="status">{current.mine_submitted ? "You have submitted." : "You have not submitted yet."} {current.partner_submitted ? `${otherName} has submitted.` : `${otherName} is still answering.`} The answer itself stays hidden.</p>
      <label>Your private answer
        <textarea maxLength={answerLimit(current.mode)} value={answerText} onChange={(event) => setDraft(event.target.value)} />
      </label>
      <p className="opening-note">{answerText.length} / {answerLimit(current.mode)} characters. {current.mode === "quick_spark" ? "A sentence or two is enough." : "A short paragraph is welcome. Share only what you want."}</p>
      <div className="opening-actions">
        <button type="button" className="member-action secondary" disabled={busy} onClick={() => void save(false)}>Save draft</button>
        <button type="button" className="member-action" disabled={busy} onClick={() => void save(true)}>Submit answer</button>
        {canOfferReveal(current) ? <button type="button" className="member-action" disabled={busy} onClick={() => void reveal()}>Reveal together</button> : null}
      </div>
    </div> : null}
    {revealed ? <div className="opening-reveal" aria-live="polite">
      <h3>Both answers</h3>
      <article><strong>You</strong><p>{revealedMine}</p></article>
      <article><strong>{otherName}</strong><p>{revealedPartner}</p></article>
      {suggestions.length > 0 ? <div className="opening-follow"><p>If you want to continue, these stay in the message box until you send them.</p>{suggestions.map((text) => <button type="button" key={text} className="member-action secondary" onClick={() => onDraft(text)}>{text}</button>)}</div> : null}
      <button type="button" className="member-action" onClick={onClose}>Continue the conversation</button>
    </div> : null}
    {current ? <div className="opening-actions">
      <button type="button" className="member-action secondary" disabled={busy} onClick={() => void begin(current.mode === "quick_spark" ? "deep_dive" : "quick_spark")}>Start a different opening</button>
      <button type="button" className="member-action secondary" disabled={busy} onClick={() => void closeOpening("skip")}>Skip this opening</button>
      <button type="button" className="member-action secondary" disabled={busy} onClick={() => void closeOpening("exit")}>Leave for messages</button>
    </div> : null}
    {history.length > 0 ? <div className="opening-history"><h3>Earlier openings</h3>{history.map((session) => {
      const own = displayAnswer(session, "mine");
      const theirs = displayAnswer(session, "partner");
      return <article key={session.id}><p>{session.prompt?.title ?? "Opening"} · {session.status}</p>{session.status === "revealed" ? <><p><strong>You.</strong> {own}</p><p><strong>{otherName}.</strong> {theirs}</p></> : <p>Unrevealed answers stay private.</p>}</article>;
    })}</div> : null}
  </section>;
}
