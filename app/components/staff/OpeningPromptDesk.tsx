"use client";

import { useState } from "react";
import { supabase } from "@/app/lib/supabase/client";
import { staffPromptAccess, type OpeningMode } from "@/app/lib/messaging/opening-acts";
import type { StaffConsoleLink } from "@/app/lib/staff/staff-dashboard";

export type StaffOpeningPrompt = {
  id: string;
  category: string;
  mode: OpeningMode;
  title: string;
  question: string;
  explanation: string | null;
  follow_up: string | null;
  intimacy_level: string;
  estimated_minutes: number;
  is_active: boolean;
  sort_order: number;
};

const CATEGORIES = ["personality", "lifestyle", "interests", "values", "communication", "family", "future", "romance", "growth", "compatibility"];
const EMPTY = { id: "", category: "personality", mode: "quick_spark" as OpeningMode, title: "", question: "", explanation: "", follow_up: "", intimacy_level: "light", estimated_minutes: 2, is_active: false, sort_order: 100 };

export default function OpeningPromptDesk({ role, navigation, prompts, unavailable }: { role: "moderator" | "admin" | "super_admin"; navigation: StaffConsoleLink[]; prompts: StaffOpeningPrompt[] | null; unavailable: boolean }) {
  const access = staffPromptAccess(role);
  const [rows, setRows] = useState(prompts ?? []);
  const [form, setForm] = useState(EMPTY);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const canEdit = access === "edit" || access === "manage";

  function edit(prompt: StaffOpeningPrompt) {
    setForm({ ...prompt, explanation: prompt.explanation ?? "", follow_up: prompt.follow_up ?? "" });
  }

  async function save() {
    if (!supabase || !canEdit) return;
    setBusy(true);
    setNotice("");
    const active = access === "manage" ? form.is_active : form.id ? rows.find((row) => row.id === form.id)?.is_active === true : false;
    const { data, error } = await supabase.rpc("joyheart_save_opening_prompt", {
      p_id: form.id || null,
      p_category: form.category,
      p_mode: form.mode,
      p_title: form.title,
      p_question: form.question,
      p_explanation: form.explanation,
      p_follow_up: form.follow_up,
      p_intimacy: form.intimacy_level,
      p_estimated_minutes: Number(form.estimated_minutes),
      p_sort_order: Number(form.sort_order),
      p_active: active,
    });
    setBusy(false);
    if (error || typeof data !== "string") { setNotice("The prompt could not be saved."); return; }
    const next = { ...form, id: data, explanation: form.explanation || null, follow_up: form.follow_up || null, is_active: active };
    setRows((current) => current.some((row) => row.id === data) ? current.map((row) => row.id === data ? next : row) : [...current, next]);
    setForm(EMPTY);
    setNotice("Prompt saved.");
  }

  return <main className="staff-review-page">
    <div className="staff-review-shell">
      <p className="staff-admin-link">{navigation.map((item) => <a key={item.href} href={item.href}>{item.label}</a>)}</p>
      <h1>Opening prompts</h1>
      <p>{access === "read" ? "You can read the catalogue. An admin can edit prompts. Only a super admin can make one active." : access === "edit" ? "You can edit prompts. Active or inactive status stays as it is unless a super admin changes it." : "You can edit prompts and choose which ones members can use."}</p>
      {unavailable ? <p className="member-alert" role="status">Opening prompts are not available yet. Existing conversations and staff tools are unchanged.</p> : null}
      {notice ? <p className="member-alert" role="status">{notice}</p> : null}
      <div className="opening-catalogue">{rows.map((prompt) => <article key={prompt.id}><h3>{prompt.title}</h3><p>{prompt.mode === "quick_spark" ? "Quick Spark" : "Deep Dive"} · {prompt.category} · {prompt.is_active ? "Active" : "Inactive"}</p><p>{prompt.question}</p>{canEdit ? <button type="button" className="member-action secondary" onClick={() => edit(prompt)}>Edit</button> : null}</article>)}</div>
      {canEdit ? <form className="staff-admin-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <label>Category<select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}>{CATEGORIES.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label>Mode<select value={form.mode} onChange={(event) => setForm({ ...form, mode: event.target.value as OpeningMode })}><option value="quick_spark">Quick Spark</option><option value="deep_dive">Deep Dive</option></select></label>
        <label>Title<input value={form.title} maxLength={80} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
        <label>Question<textarea value={form.question} maxLength={400} onChange={(event) => setForm({ ...form, question: event.target.value })} /></label>
        <label>Explanation<input value={form.explanation} maxLength={400} onChange={(event) => setForm({ ...form, explanation: event.target.value })} /></label>
        <label>Follow-up<input value={form.follow_up} maxLength={240} onChange={(event) => setForm({ ...form, follow_up: event.target.value })} /></label>
        <label>Intimacy<select value={form.intimacy_level} onChange={(event) => setForm({ ...form, intimacy_level: event.target.value })}><option value="light">Light</option><option value="steady">Steady</option><option value="deeper">Deeper</option></select></label>
        <label>Minutes<input type="number" min={1} max={30} value={form.estimated_minutes} onChange={(event) => setForm({ ...form, estimated_minutes: Number(event.target.value) })} /></label>
        <label>Sort<input type="number" value={form.sort_order} onChange={(event) => setForm({ ...form, sort_order: Number(event.target.value) })} /></label>
        <label>Active<input type="checkbox" checked={form.is_active} disabled={access !== "manage"} onChange={(event) => setForm({ ...form, is_active: event.target.checked })} /></label>
        <button type="submit" className="member-action" disabled={busy}>{form.id ? "Save prompt" : "Add prompt"}</button>
      </form> : null}
    </div>
  </main>;
}
