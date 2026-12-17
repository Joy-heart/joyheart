"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/app/lib/supabase/client";
import {
  applyDiscoveryFilters,
  commitAgeDraft,
  decideSwipe,
  DEFAULT_DISCOVERY_FILTERS,
  explainCompatibility,
  filterSummary,
  filtersAreReversed,
  intentionOptions,
  normalizeDiscoveryFilters,
  typeAgeDraft,
  type DiscoveryCandidate,
  type DiscoveryFilters,
} from "@/app/lib/discovery/filters";
import { DIALOG_FOCUSABLE, nextFocusableIndex, restoreDialogFocus } from "@/app/lib/discovery/dialog-focus";
import { discoveryEmptyCopy } from "@/app/lib/discovery/empty-state";
import { emptyOwnDiscoveryState, interpretOwnDiscoveryQueries, type OwnDiscoveryState } from "@/app/lib/discovery/own-completion";

type MatchResult = { matched?: boolean; match_id?: string | null };

export default function DiscoveryExperience() {
  const [items, setItems] = useState<DiscoveryCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState(false);
  const [filters, setFilters] = useState<DiscoveryFilters>(DEFAULT_DISCOVERY_FILTERS);
  const [ageDraft, setAgeDraft] = useState({ min: String(DEFAULT_DISCOVERY_FILTERS.ageMin), max: String(DEFAULT_DISCOVERY_FILTERS.ageMax) });
  const [ageMessage, setAgeMessage] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [matched, setMatched] = useState<DiscoveryCandidate | null>(null);
  const [welcome, setWelcome] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [ownCompletion, setOwnCompletion] = useState<OwnDiscoveryState>(emptyOwnDiscoveryState());
  const pointer = useRef<{ id: number; startX: number; startY: number } | null>(null);
  const lastAction = useRef<{ candidate: DiscoveryCandidate; action: "like" | "pass"; matched: boolean } | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const discardOpener = useRef(false);
  const filtersButtonRef = useRef<HTMLButtonElement | null>(null);
  const cardRef = useRef<HTMLElement | null>(null);
  const detailsCloseRef = useRef<HTMLButtonElement | null>(null);
  const matchCloseRef = useRef<HTMLButtonElement | null>(null);
  const detailsDialogRef = useRef<HTMLDivElement | null>(null);
  const matchDialogRef = useRef<HTMLDivElement | null>(null);
  const pageRef = useRef<HTMLDivElement | null>(null);
  const detailsTitleId = useId();
  const matchTitleId = useId();

  const safeFilters = useMemo(() => normalizeDiscoveryFilters(filters), [filters]);
  const visible = useMemo(() => applyDiscoveryFilters(items, safeFilters), [items, safeFilters]);
  const current = visible[0] ?? null;
  const next = visible[1] && visible[1].display_name ? visible[1] : null;
  const reversed = filtersAreReversed(safeFilters);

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
    const located = await supabase.rpc("joyheart_discover_candidates", {
      p_limit: 20,
      p_country: safeFilters.country.trim(),
      p_region: safeFilters.region.trim(),
      p_city: safeFilters.city.trim(),
    });
    let data = located.data;
    let requestError = located.error;
    const unsupported = requestError && /could not find the function|schema cache|PGRST202/i.test(requestError.message ?? "");
    if (unsupported) {
      const legacy = await supabase.rpc("joyheart_discover_candidates", { p_limit: 20 });
      data = legacy.data;
      requestError = legacy.error;
    }
    const { data: authData, error: authError } = await supabase.auth.getUser();
    const memberId = authError ? null : authData.user?.id ?? null;
    if (!memberId) {
      setOwnCompletion(emptyOwnDiscoveryState());
      setError(true);
      setNotice("Discovery could not confirm your account. Please sign in again.");
      setItems([]);
      setLoading(false);
      return;
    }
    const [settings, photoRows, launch, ownProfile, answers] = await Promise.all([
      supabase.rpc("joyheart_get_own_profile_private_settings"),
      supabase.from("profile_photos").select("user_id,moderation_status").eq("user_id", memberId),
      supabase.rpc("joyheart_discovery_launch_open"),
      supabase.from("profiles").select("user_id").eq("user_id", memberId).maybeSingle(),
      supabase.from("member_personality_answers").select("user_id,answers").eq("user_id", memberId).maybeSingle(),
    ]);
    const statusRow = Array.isArray(settings.data) ? settings.data[0] : settings.data;
    const completion = interpretOwnDiscoveryQueries({
      memberId,
      profile: ownProfile.data,
      profileError: Boolean(ownProfile.error),
      photos: photoRows.data,
      photosError: Boolean(photoRows.error),
      answers: answers.data,
      answersError: Boolean(answers.error),
      publicationStatus: typeof statusRow?.publication_status === "string" ? statusRow.publication_status : null,
      settingsError: Boolean(settings.error),
      launchOpen: typeof launch.data === "boolean" ? launch.data : null,
      launchError: Boolean(launch.error),
    });
    setOwnCompletion(completion);
    if (requestError) {
      setError(true);
      setNotice("We couldn't load recommendations. Please try again.");
      setItems([]);
    } else {
      setItems((data ?? []) as DiscoveryCandidate[]);
    }
    setLoading(false);
  }, [safeFilters.country, safeFilters.region, safeFilters.city]);

  useEffect(() => {
    const handle = window.setTimeout(() => { void load(); }, 250);
    return () => window.clearTimeout(handle);
  }, [load]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("welcome") === "1") setWelcome(true);
  }, []);

  const pendingDeckFocus = useRef(false);

  useLayoutEffect(() => {
    if (!pendingDeckFocus.current || matched || detailsOpen) return;
    pendingDeckFocus.current = false;
    const target = restoreDialogFocus(null, cardRef.current, filtersButtonRef.current, true);
    target?.focus();
  }, [current?.candidate_id, matched, detailsOpen]);

  function rememberFocus() {
    discardOpener.current = false;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : cardRef.current;
  }

  function restoreFocus() {
    const discard = discardOpener.current;
    window.requestAnimationFrame(() => {
      const target = restoreDialogFocus(returnFocus.current, cardRef.current, filtersButtonRef.current, discard);
      target?.focus();
    });
  }

  useEffect(() => {
    const root = matched ? matchDialogRef.current : detailsOpen ? detailsDialogRef.current : null;
    if (!root) return;
    const page = pageRef.current;
    page?.setAttribute("inert", "");
    root.focus();
    function focusables() {
      return Array.from(root.querySelectorAll<HTMLElement>(DIALOG_FOCUSABLE));
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        if (matched) setMatched(null);
        else setDetailsOpen(false);
        restoreFocus();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (!items.length) return;
      event.preventDefault();
      const activeIndex = items.indexOf(document.activeElement as HTMLElement);
      const next = nextFocusableIndex(items.length, activeIndex, event.shiftKey);
      items[next]?.focus();
    }
    function onFocusIn(event: FocusEvent) {
      if (event.target instanceof Node && root.contains(event.target)) return;
      (focusables()[0] ?? root).focus();
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      page?.removeAttribute("inert");
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [detailsOpen, matched]);

  const ageDraftRef = useRef(ageDraft);
  const filtersRef = useRef(filters);
  ageDraftRef.current = ageDraft;
  filtersRef.current = filters;

  function commitAges(nextDraft = ageDraftRef.current) {
    const result = commitAgeDraft(nextDraft.min, nextDraft.max, filtersRef.current);
    if (!result.applied) {
      setAgeMessage(result.message ?? "");
      return;
    }
    setFilters(result.filters);
    setAgeDraft({ min: String(result.filters.ageMin), max: String(result.filters.ageMax) });
    setAgeMessage(result.message ?? "");
  }

  function resetFilters() {
    setFilters(DEFAULT_DISCOVERY_FILTERS);
    setAgeDraft({ min: String(DEFAULT_DISCOVERY_FILTERS.ageMin), max: String(DEFAULT_DISCOVERY_FILTERS.ageMax) });
    setAgeMessage("");
  }

  async function respond(candidate: DiscoveryCandidate, action: "like" | "pass") {
    if (!supabase || busy) return;
    setBusy(true);
    setNotice("");
    setDragX(action === "like" ? 360 : -360);
    const { data, error: actionError } = await supabase.rpc("joyheart_record_interaction", {
      p_target_id: candidate.candidate_id,
      p_action: action,
    });
    setBusy(false);
    setDragX(0);
    setDragging(false);
    if (actionError) {
      setNotice(actionError.message.includes("unavailable for discovery")
        ? "This profile is no longer available. Refresh your recommendations."
        : "We couldn't save that choice. Please try again.");
      return;
    }
    const result = (Array.isArray(data) ? data[0] : data) as MatchResult | null;
    const didMatch = action === "like" && Boolean(result?.matched);
    lastAction.current = { candidate, action, matched: didMatch };
    setCanUndo(action === "like" && !didMatch);
    setItems((currentItems) => currentItems.filter((item) => item.candidate_id !== candidate.candidate_id));
    setDetailsOpen(false);
    if (didMatch) {
      rememberFocus();
      discardOpener.current = true;
      setMatched(candidate);
      setNotice("");
    } else {
      pendingDeckFocus.current = true;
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
    setCanUndo(false);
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
    discardOpener.current = true;
    restoreFocus();
    setNotice("Member blocked. They will not appear in Discovery.");
  }

  function onPointerDown(event: React.PointerEvent) {
    if (!current || busy || event.button > 0) return;
    pointer.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY };
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: React.PointerEvent) {
    if (!pointer.current || pointer.current.id !== event.pointerId) return;
    const dx = event.clientX - pointer.current.startX;
    const dy = event.clientY - pointer.current.startY;
    if (Math.abs(dy) > Math.abs(dx) && Math.abs(dx) < 24) return;
    setDragX(dx);
  }

  function finishPointer(event: React.PointerEvent) {
    if (!pointer.current || pointer.current.id !== event.pointerId || !current) return;
    const delta = event.clientX - pointer.current.startX;
    pointer.current = null;
    setDragging(false);
    const decision = decideSwipe(delta);
    if (decision) void respond(current, decision);
    else setDragX(0);
  }

  function onCardKeyDown(event: React.KeyboardEvent) {
    if (!current || busy) return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      void respond(current, "like");
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      void respond(current, "pass");
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      rememberFocus();
      setDetailsOpen(true);
    }
  }

  const rotation = Math.max(-12, Math.min(12, dragX / 18));
  const likeOpacity = Math.min(1, Math.max(0, dragX / 100));
  const passOpacity = Math.min(1, Math.max(0, -dragX / 100));

  return (
    <section className="discovery-experience">
      <div ref={pageRef}>
      <div className="discovery-toolbar">
        <div>
          <p className="safety-eyebrow">Thoughtful connections</p>
          <h1>Discover</h1>
          <p className="discovery-toolbar-copy">Meet people with intention. Swipe right to like, left to pass, or use the buttons.</p>
        </div>
        <div className="discovery-toolbar-actions">
          <button ref={filtersButtonRef} type="button" className="member-action secondary" onClick={() => setFiltersOpen((open) => !open)} aria-expanded={filtersOpen}>
            {filtersOpen ? "Hide filters" : "Filters"}
          </button>
          <button type="button" className="member-action secondary" onClick={() => void undoLast()} disabled={busy || !canUndo}>
            Undo last like
          </button>
          <Link className="member-action secondary" href="/matches">Matches</Link>
        </div>
      </div>

      {welcome && (
        <p className="profile-form-notice success" role="status">
          Welcome. Your profile details are saved. Other members only see a published profile and approved photos. Pending photos stay hidden.
        </p>
      )}

      {filtersOpen && (
        <div className="discovery-filters">
          <div className="discovery-filter-grid">
            <label>Age from
              <input inputMode="numeric" autoComplete="off" value={ageDraft.min} aria-describedby="discovery-age-note" onChange={(event) => setAgeDraft((draft) => ({ ...draft, min: typeAgeDraft(draft.min, event.target.value) }))} onBlur={(event) => commitAges({ ...ageDraftRef.current, min: event.currentTarget.value })} />
            </label>
            <label>Age to
              <input inputMode="numeric" autoComplete="off" value={ageDraft.max} aria-describedby="discovery-age-note" onChange={(event) => setAgeDraft((draft) => ({ ...draft, max: typeAgeDraft(draft.max, event.target.value) }))} onBlur={(event) => commitAges({ ...ageDraftRef.current, max: event.currentTarget.value })} />
            </label>
            <label>Country
              <input value={filters.country} onChange={(event) => setFilters((currentFilters) => ({ ...currentFilters, country: event.target.value }))} placeholder="Any country · worldwide" />
            </label>
            <label>Region, state or county
              <input value={filters.region} onChange={(event) => setFilters((currentFilters) => ({ ...currentFilters, region: event.target.value }))} placeholder="Any region" />
            </label>
            <label>City or town
              <input value={filters.city} onChange={(event) => setFilters((currentFilters) => ({ ...currentFilters, city: event.target.value }))} placeholder="Any city" />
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
            <p id="discovery-age-note">{ageMessage || (reversed ? "That age range has no overlap, so nobody is shown." : `${visible.length} of ${items.length} loaded profiles match ${filterSummary(safeFilters)}. Filters never add people the server did not return.`)}</p>
            <button type="button" className="member-action" onClick={() => commitAges()}>Apply filters</button>
            <button type="button" className="member-action secondary" onClick={resetFilters}>Reset filters</button>
          </div>
          <p className="discovery-filter-note">Empty location filters mean worldwide discovery. Saved mutual preferences still apply on the server. Precise locations are never shown.</p>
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
            <div className="empty-mark" aria-hidden="true">♡</div>
            <h2>{discoveryEmptyCopy({
              loadedCount: items.length,
              visibleCount: visible.length,
              launchOpen: ownCompletion.launchOpen,
              detailsSaved: ownCompletion.detailsSaved,
              publicationStatus: ownCompletion.publicationStatus,
              photos: ownCompletion.photos,
              completionKnown: ownCompletion.completionKnown,
              compatibilityDone: ownCompletion.compatibilityDone,
            }).title}</h2>
            <p>
              {discoveryEmptyCopy({
                loadedCount: items.length,
                visibleCount: visible.length,
                launchOpen: ownCompletion.launchOpen,
                detailsSaved: ownCompletion.detailsSaved,
                publicationStatus: ownCompletion.publicationStatus,
                photos: ownCompletion.photos,
                completionKnown: ownCompletion.completionKnown,
                compatibilityDone: ownCompletion.compatibilityDone,
              }).body}
            </p>
            <div className="discovery-empty-actions">
              {items.length > 0 && <button type="button" className="member-action" onClick={resetFilters}>Reset filters</button>}
              <Link className="member-action secondary" href="/account">Review preferences</Link>
            </div>
          </div>
        </div>
      ) : (
        <div className="discovery-stage">
          {next && (
            <article className="discovery-swipe-card discovery-swipe-next" aria-hidden="true">
              <img
                className="discovery-swipe-photo"
                src={`/api/profile-photos/member/${encodeURIComponent(next.candidate_id)}`}
                alt=""
                loading="lazy"
                referrerPolicy="no-referrer"
              />
              <div className="discovery-swipe-body">
                <h2>{next.display_name}, {next.age}</h2>
                <p className="discovery-location">Next profile</p>
              </div>
            </article>
          )}
          <article
            ref={cardRef}
            className={`discovery-swipe-card${dragging ? " is-dragging" : ""}`}
            style={{ transform: `translateX(${dragX}px) rotate(${rotation}deg)` }}
            tabIndex={0}
            role="group"
            aria-label={`${current.display_name}, ${current.age}. Arrow right likes, arrow left passes, Enter opens details.`}
            aria-keyshortcuts="ArrowLeft ArrowRight Enter"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={finishPointer}
            onPointerCancel={finishPointer}
            onKeyDown={onCardKeyDown}
          >
            <span className="discovery-stamp like" style={{ opacity: likeOpacity }} aria-hidden="true">Like</span>
            <span className="discovery-stamp pass" style={{ opacity: passOpacity }} aria-hidden="true">Pass</span>
            <img
              className="discovery-swipe-photo"
              src={`/api/profile-photos/member/${encodeURIComponent(current.candidate_id)}`}
              alt={`${current.display_name}'s approved profile photo`}
              draggable={false}
              referrerPolicy="no-referrer"
              onError={(event) => { event.currentTarget.style.opacity = "0"; }}
            />
            <div className="discovery-swipe-body">
              <div className="discovery-swipe-heading">
                <h2>{current.display_name}, {current.age}</h2>
                <span className="discovery-score">{current.compatibility_score}% match</span>
              </div>
              <p className="discovery-location">{[current.city, current.region, current.country].filter(Boolean).join(", ")}</p>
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
            <button type="button" className="discovery-control pass" disabled={busy} onClick={() => void respond(current, "pass")} aria-label={`Pass on ${current.display_name}`}>Pass</button>
            <button type="button" className="discovery-control details" onClick={() => { rememberFocus(); setDetailsOpen(true); }} aria-label={`Details for ${current.display_name}`} aria-haspopup="dialog">Details</button>
            <button type="button" className="discovery-control like" disabled={busy} onClick={() => void respond(current, "like")} aria-label={`Like ${current.display_name}`}>{busy ? "Saving" : "Like"}</button>
          </div>
          <p className="discovery-hint">Drag the card, or use Pass and Like. Keyboard: Left to pass, Right to like, Enter for details. Only approved photos are requested.</p>
        </div>
      )}
      </div>

      {detailsOpen && current && (
        <div ref={detailsDialogRef} className="discovery-details" role="dialog" aria-modal="true" aria-labelledby={detailsTitleId} tabIndex={-1}>
          <div className="discovery-details-panel">
            <div className="discovery-details-heading">
              <h2 id={detailsTitleId}>{current.display_name}, {current.age}</h2>
              <button ref={detailsCloseRef} type="button" className="member-action secondary" onClick={() => { setDetailsOpen(false); restoreFocus(); }}>Close</button>
            </div>
            <p>{[current.city, current.region, current.country].filter(Boolean).join(", ") || "International member"}</p>
            {current.relationship_intention && <p><strong>Looking for:</strong> {current.relationship_intention}</p>}
            {current.bio && <p>{current.bio}</p>}
            {current.interests?.length ? <div className="discovery-interests">{current.interests.map((interest) => <span key={interest}>{interest}</span>)}</div> : null}
            <div className="discovery-reasons">
              <strong>Why you may connect</strong>
              <ul>{explainCompatibility(current).map((reason) => <li key={reason}>{reason}</li>)}</ul>
            </div>
            <div className="discovery-details-actions">
              <Link className="member-action" href={`/members/${encodeURIComponent(current.candidate_id)}`}>View full profile</Link>
              <Link className="member-action secondary" href={`/report?member=${encodeURIComponent(current.candidate_id)}`}>Report profile</Link>
              <button type="button" className="member-action secondary" onClick={() => void blockCurrent()} disabled={busy}>Block member</button>
            </div>
          </div>
        </div>
      )}

      {matched && (
        <div ref={matchDialogRef} className="discovery-match" role="dialog" aria-modal="true" aria-labelledby={matchTitleId} tabIndex={-1}>
          <div className="discovery-match-panel">
            <p className="safety-eyebrow">Mutual like</p>
            <h2 id={matchTitleId}>It's a match with {matched.display_name}</h2>
            <p>You both liked each other. Start a private conversation when you're ready.</p>
            <div className="discovery-details-actions">
              <Link className="member-action" href="/matches">Open matches</Link>
              <button ref={matchCloseRef} type="button" className="member-action secondary" onClick={() => { setMatched(null); restoreFocus(); }}>Keep discovering</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
