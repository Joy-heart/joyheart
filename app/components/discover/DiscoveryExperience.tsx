"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/app/lib/supabase/client";
import {
  applyDiscoveryFilters,
  DEFAULT_DISCOVERY_FILTERS,
  explainCompatibility,
  filterSummary,
  intentionOptions,
  type DiscoveryCandidate,
  type DiscoveryFilters,
} from "@/app/lib/discovery/filters";

type MatchResult = { matched?: boolean; match_id?: string | null };

export default function DiscoveryExperience() {
  const [items, setItems] = useState<DiscoveryCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState(false);
  const [filters, setFilters] = useState<DiscoveryFilters>(DEFAULT_DISCOVERY_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [matched, setMatched] = useState<DiscoveryCandidate | null>(null);
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const pointer = useRef<{ id: number; startX: number } | null>(null);
  const lastAction = useRef<{ candidate: DiscoveryCandidate; action: "like" | "pass"; matched: boolean } | null>(null);

  const visible = useMemo(() => applyDiscoveryFilters(items, filters), [items, filters]);
  const current = visible[0] ?? null;
  const next = visible[1] ?? null;

  const load = useCallback(async () => {
    if (!supabase) {
      setError(true);
      setNotice("Discovery is temporarily unavailable. Please try again.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(false);
    setNotice("");
    const { data, error: requestError } = await supabase.rpc("joyheart_discover_candidates", { p_limit: 20 });
    if (requestError) {
      setError(true);
      setNotice("We couldn't load recommendations. Please try again.");
      setItems([]);
    } else {
      setItems((data ?? []) as DiscoveryCandidate[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function respond(candidate: DiscoveryCandidate, action: "like" | "pass") {
    if (!supabase || busy) return;
    setBusy(true);
    setNotice("");
    const { data, error: actionError } = await supabase.rpc("joyheart_record_interaction", {
      p_target_id: candidate.candidate_id,
      p_action: action,
    });
    setBusy(false);
    setDragX(0);
    if (actionError) {
      setNotice(actionError.message.includes("unavailable for discovery")
        ? "This profile is no longer available. Refresh your recommendations."
        : "We couldn't save that choice. Please try again.");
      return;
    }
    const result = (Array.isArray(data) ? data[0] : data) as MatchResult | null;
    const didMatch = action === "like" && Boolean(result?.matched);
    lastAction.current = { candidate, action, matched: didMatch };
    setItems((currentItems) => currentItems.filter((item) => item.candidate_id !== candidate.candidate_id));
    setDetailsOpen(false);
    if (didMatch) {
      setMatched(candidate);
      setNotice("");
    } else {
      setNotice(action === "like" ? "Like sent. We'll let you know if it's mutual." : "Passed. You won't see this profile again.");
    }
  }

  async function undoLast() {
    const last = lastAction.current;
    if (!last || !supabase || busy) return;
    if (last.action !== "like" || last.matched) {
      setNotice(last.matched
        ? "A match can't be undone from here. Use Unmatch in the conversation."
        : "Passes can't be undone. Discovery keeps previous decisions private.");
      return;
    }
    setBusy(true);
    const { error: undoError } = await supabase.rpc("joyheart_remove_like", { p_target_id: last.candidate.candidate_id });
    setBusy(false);
    if (undoError) {
      setNotice(undoError.message.includes("already a match")
        ? "You are already matched. Use Unmatch from the conversation."
        : "We couldn't undo that like. Please try again.");
      return;
    }
    setItems((currentItems) => [last.candidate, ...currentItems.filter((item) => item.candidate_id !== last.candidate.candidate_id)]);
    lastAction.current = null;
    setNotice("Last like undone.");
  }

  async function blockCurrent() {
    if (!current || !supabase || busy) return;
    if (!window.confirm(`Block ${current.display_name}? They will no longer appear in Discovery.`)) return;
    setBusy(true);
    const { error: blockError } = await supabase.rpc("joyheart_block_member", { p_target_id: current.candidate_id });
    setBusy(false);
    if (blockError) {
      setNotice("We couldn't block this member. Please try again from their profile.");
      return;
    }
    setItems((currentItems) => currentItems.filter((item) => item.candidate_id !== current.candidate_id));
    setDetailsOpen(false);
    setNotice("Member blocked. They will not appear in Discovery.");
  }

  function onPointerDown(event: React.PointerEvent) {
    if (!current || busy) return;
    pointer.current = { id: event.pointerId, startX: event.clientX };
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: React.PointerEvent) {
    if (!pointer.current || pointer.current.id !== event.pointerId) return;
    setDragX(event.clientX - pointer.current.startX);
  }

  function onPointerUp(event: React.PointerEvent) {
    if (!pointer.current || pointer.current.id !== event.pointerId || !current) return;
    const delta = event.clientX - pointer.current.startX;
    pointer.current = null;
    setDragging(false);
    if (Math.abs(delta) > 110) {
      void respond(current, delta > 0 ? "like" : "pass");
    } else {
      setDragX(0);
    }
  }

  const rotation = Math.max(-12, Math.min(12, dragX / 18));
  const likeOpacity = Math.min(1, Math.max(0, dragX / 120));
  const passOpacity = Math.min(1, Math.max(0, -dragX / 120));

  return (
    <section className="discovery-experience" aria-live="polite">
      <div className="discovery-toolbar">
        <div>
          <p className="safety-eyebrow">Thoughtful connections</p>
          <h1>Discover</h1>
          <p className="discovery-toolbar-copy">Meet people with intention. Swipe right to like, left to pass.</p>
        </div>
        <div className="discovery-toolbar-actions">
          <button type="button" className="member-action secondary" onClick={() => setFiltersOpen((open) => !open)}>
            {filtersOpen ? "Hide filters" : "Filters"}
          </button>
          <button type="button" className="member-action secondary" onClick={() => void undoLast()} disabled={busy || !lastAction.current}>
            Undo last like
          </button>
          <Link className="member-action secondary" href="/matches">Matches</Link>
        </div>
      </div>

      {filtersOpen && (
        <div className="discovery-filters">
          <div className="discovery-filter-grid">
            <label>Age from
              <input type="number" min={18} max={120} value={filters.ageMin} onChange={(event) => setFilters((currentFilters) => ({ ...currentFilters, ageMin: Number(event.target.value) || 18 }))} />
            </label>
            <label>Age to
              <input type="number" min={18} max={120} value={filters.ageMax} onChange={(event) => setFilters((currentFilters) => ({ ...currentFilters, ageMax: Number(event.target.value) || 99 }))} />
            </label>
            <label>Country
              <input value={filters.country} onChange={(event) => setFilters((currentFilters) => ({ ...currentFilters, country: event.target.value }))} placeholder="Any country" />
            </label>
            <label>Intention
              <select value={filters.intention} onChange={(event) => setFilters((currentFilters) => ({ ...currentFilters, intention: event.target.value }))}>
                <option value="">Any intention</option>
                {intentionOptions().map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            </label>
            <label>Shared interest
              <input value={filters.interest} onChange={(event) => setFilters((currentFilters) => ({ ...currentFilters, interest: event.target.value }))} placeholder="e.g. travel" />
            </label>
          </div>
          <div className="discovery-filter-footer">
            <p>{visible.length} of {items.length} loaded profiles match {filterSummary(filters)}.</p>
            <button type="button" className="member-action secondary" onClick={() => setFilters(DEFAULT_DISCOVERY_FILTERS)}>Reset filters</button>
          </div>
          <p className="discovery-filter-note">Filters refine the profiles already returned by JoyHeart's secure ranking. Saved age, country, intention and mutual preferences still apply on the server. Precise locations are never shown.</p>
        </div>
      )}

      {notice && <p className={error ? "profile-form-notice error" : "profile-form-notice success"} role="status">{notice}</p>}

      {loading ? (
        <div className="member-panel"><p role="status">Finding compatible people…</p></div>
      ) : error ? (
        <div className="member-panel">
          <div className="member-empty">
            <h2>Recommendations unavailable</h2>
            <p>{notice}</p>
            <button className="member-action" type="button" onClick={() => void load()}>Try again</button>
          </div>
        </div>
      ) : !current ? (
        <div className="member-panel">
          <div className="member-empty">
            <div className="empty-mark">♡</div>
            <h2>{items.length === 0 ? "Your discovery space is being prepared" : "No profiles match these filters"}</h2>
            <p>
              {items.length === 0
                ? "Member discovery is still safely closed while launch checks finish, or no eligible members match your saved preferences. Your private preferences are saved. No unapproved photos or private details are shown."
                : "Try widening the age range, clearing a country, or resetting filters. The people already loaded are the only ones currently available to you."}
            </p>
            <div className="discovery-empty-actions">
              {items.length > 0 && <button type="button" className="member-action" onClick={() => setFilters(DEFAULT_DISCOVERY_FILTERS)}>Reset filters</button>}
              <Link className="member-action secondary" href="/account">Review preferences</Link>
            </div>
          </div>
        </div>
      ) : (
        <div className="discovery-stage">
          {next && (
            <article className="discovery-swipe-card discovery-swipe-next" aria-hidden="true">
              <div className="discovery-swipe-photo" />
              <div className="discovery-swipe-body">
                <h2>{next.display_name}</h2>
              </div>
            </article>
          )}
          <article
            className={`discovery-swipe-card${dragging ? " is-dragging" : ""}`}
            style={{ transform: `translateX(${dragX}px) rotate(${rotation}deg)` }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            <span className="discovery-stamp like" style={{ opacity: likeOpacity }}>Like</span>
            <span className="discovery-stamp pass" style={{ opacity: passOpacity }}>Pass</span>
            <img
              className="discovery-swipe-photo"
              src={`/api/profile-photos/member/${encodeURIComponent(current.candidate_id)}`}
              alt={`${current.display_name}'s approved profile photo`}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={(event) => { event.currentTarget.style.opacity = "0"; }}
            />
            <div className="discovery-swipe-body">
              <div className="discovery-swipe-heading">
                <h2>{current.display_name}, {current.age}</h2>
                <span className="discovery-score">{current.compatibility_score}% match</span>
              </div>
              <p className="discovery-location">{[current.city, current.country].filter(Boolean).join(", ")}</p>
              {current.relationship_intention && <p className="discovery-intention">{current.relationship_intention}</p>}
              {current.bio && <p className="discovery-bio">{current.bio}</p>}
              {current.interests?.length ? (
                <div className="discovery-interests">{current.interests.slice(0, 8).map((interest) => <span key={interest}>{interest}</span>)}</div>
              ) : null}
              <div className="discovery-reasons">
                <strong>Why you may connect</strong>
                <ul>{explainCompatibility(current).map((reason) => <li key={reason}>{reason}</li>)}</ul>
              </div>
            </div>
          </article>

          <div className="discovery-controls">
            <button type="button" className="discovery-control pass" disabled={busy} onClick={() => void respond(current, "pass")} aria-label="Pass">Pass</button>
            <button type="button" className="discovery-control details" onClick={() => setDetailsOpen(true)} aria-label="Profile details">Details</button>
            <button type="button" className="discovery-control like" disabled={busy} onClick={() => void respond(current, "like")} aria-label="Like">{busy ? "…" : "Like"}</button>
          </div>
          <p className="discovery-hint">Drag the card, or use the buttons. Only approved photos are shown.</p>
        </div>
      )}

      {detailsOpen && current && (
        <div className="discovery-details" role="dialog" aria-modal="true" aria-labelledby="discovery-details-title">
          <div className="discovery-details-panel">
            <div className="discovery-details-heading">
              <h2 id="discovery-details-title">{current.display_name}, {current.age}</h2>
              <button type="button" className="member-action secondary" onClick={() => setDetailsOpen(false)}>Close</button>
            </div>
            <p>{[current.city, current.country].filter(Boolean).join(", ") || "International member"}</p>
            {current.relationship_intention && <p><strong>Looking for:</strong> {current.relationship_intention}</p>}
            {current.bio && <p>{current.bio}</p>}
            {current.interests?.length ? <div className="discovery-interests">{current.interests.map((interest) => <span key={interest}>{interest}</span>)}</div> : null}
            <div className="discovery-reasons">
              <strong>Why you may connect</strong>
              <ul>{explainCompatibility(current).map((reason) => <li key={reason}>{reason}</li>)}</ul>
            </div>
            <div className="discovery-details-actions">
              <Link className="member-action" href={`/members/${encodeURIComponent(current.candidate_id)}`}>View full profile</Link>
              <Link className="member-action secondary" href={`/report?member=${encodeURIComponent(current.candidate_id)}`}>Report</Link>
              <button type="button" className="member-action secondary" onClick={() => void blockCurrent()} disabled={busy}>Block</button>
            </div>
          </div>
        </div>
      )}

      {matched && (
        <div className="discovery-match" role="dialog" aria-modal="true" aria-labelledby="discovery-match-title">
          <div className="discovery-match-panel">
            <p className="safety-eyebrow">Mutual like</p>
            <h2 id="discovery-match-title">It's a match with {matched.display_name}</h2>
            <p>You both liked each other. Start a private conversation when you're ready.</p>
            <div className="discovery-details-actions">
              <Link className="member-action" href="/matches">Open matches</Link>
              <button type="button" className="member-action secondary" onClick={() => setMatched(null)}>Keep discovering</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
