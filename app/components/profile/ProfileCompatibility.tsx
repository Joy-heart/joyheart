"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "@/app/lib/supabase/client";
import { nextProfileStep, countPhotos } from "@/app/lib/profile/completion";
import { allCompatibilityQuestionsAnswered, readOwnAnswerKeys } from "@/app/lib/profile/own-answers";
import { displayCountryPreference, normalizeCountryPreferences } from "@/app/lib/locations/countries";

type Preferences = {
  preferred_age_min: number;
  preferred_age_max: number;
  preferred_countries: string[];
  preferred_languages: string[];
  relationship_intentions: string[];
  discovery_enabled: boolean;
};

const intentions = ["Long-term relationship", "Serious relationship", "Marriage-minded", "Life partner", "Friendship first", "Casual dating"];
const questions = [
  { key: "communication", title: "How do you prefer to communicate?", options: ["A thoughtful conversation", "A little message throughout the day", "Phone or video calls", "A balance of all three"] },
  { key: "weekend", title: "What does your ideal weekend look like?", options: ["Quiet time and recharging", "Exploring somewhere new", "Friends, family and social time", "Outdoor activities and adventure"] },
  { key: "conflict", title: "When something is bothering you, what helps most?", options: ["Talk it through calmly", "Take a little time, then talk", "Write down how I feel", "Listen first and understand each other"] },
  { key: "values", title: "Which qualities matter most in a relationship?", options: ["Trust and honesty", "Kindness and respect", "Shared goals and commitment", "Humour and friendship"] },
  { key: "affection", title: "How do you most naturally show affection?", options: ["Words and encouragement", "Time and attention", "Helpful actions", "Thoughtful gestures and touch"] },
  { key: "pace", title: "What pace feels right when getting to know someone?", options: ["Slow and intentional", "Steady with regular communication", "Open to seeing how it develops"] },
];

function splitList(value: string, limit: number) {
  return [...new Set(value.split(",").map((part) => part.trim()).filter(Boolean))].slice(0, limit);
}

function goToNextStep(href: string | null) {
  if (!href || typeof document === "undefined") return;
  if (href.startsWith("#")) {
    document.getElementById(href.slice(1))?.scrollIntoView({ block: "start" });
    if (window.location.hash !== href) window.history.replaceState(null, "", href);
    return;
  }
  window.location.assign(href);
}

function validateAnswers(value: Record<string, string>) {
  for (const [key, answer] of Object.entries(value)) {
    const question = questions.find((item) => item.key === key);
    if (!question || !question.options.includes(answer)) return false;
  }
  return true;
}

export default function ProfileCompatibility() {
  const [preferences, setPreferences] = useState<Preferences>({
    preferred_age_min: 18, preferred_age_max: 99, preferred_countries: [],
    preferred_languages: [], relationship_intentions: [], discovery_enabled: false,
  });
  const [countries, setCountries] = useState("");
  const [languages, setLanguages] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [nextHref, setNextHref] = useState<string | null>(null);
  const noticeRef = useRef<HTMLParagraphElement | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    async function load() {
      if (!supabase) {
        if (active) {
          setError(true);
          setNotice("Private profile settings are temporarily unavailable. Please try again.");
          setLoading(false);
        }
        return;
      }
      try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!user) throw new Error("Please sign in again to load your private settings.");
      if (!active) return;
      const [prefResult, answerResult] = await Promise.all([
        supabase.from("member_discovery_preferences").select("preferred_age_min,preferred_age_max,preferred_countries,preferred_languages,relationship_intentions,discovery_enabled").eq("user_id", user.id).maybeSingle(),
        supabase.from("member_personality_answers").select("user_id, answers").eq("user_id", user.id).maybeSingle(),
      ]);
      if (!active) return;
      if (prefResult.error || answerResult.error) {
        throw new Error("We couldn't load all your private settings. Please try again.");
      }
      if (prefResult.data) {
        const p = prefResult.data as Preferences;
        setPreferences(p);
        setCountries(p.preferred_countries.map((item) => displayCountryPreference(String(item))).join(", "));
        setLanguages(p.preferred_languages.join(", "));
      }
      const ownAnswers = readOwnAnswerKeys(user.id, answerResult.data, false);
      if (ownAnswers.status === "unknown") {
        throw new Error("Your compatibility answers could not be matched to this account.");
      }
      if (answerResult.data?.answers && typeof answerResult.data.answers === "object" && !Array.isArray(answerResult.data.answers)) {
        const stored = answerResult.data.answers as Record<string, string>;
        if (validateAnswers(stored)) setAnswers(stored);
      }
      setLoading(false);
      } catch (loadError) {
        if (active) {
          setError(true);
          setNotice(loadError instanceof Error ? loadError.message : "We couldn't load your private settings. Please try again.");
          setLoading(false);
        }
      }
    }
    setLoading(true);
    void load();
    return () => { active = false; };
  }, [attempt]);

  useEffect(() => {
    if (!notice) return;
    if (nextHref && !error) {
      goToNextStep(nextHref);
      return;
    }
    noticeRef.current?.scrollIntoView({ block: "center" });
  }, [notice, nextHref, error]);

  function toggleIntention(value: string) {
    setPreferences((current) => ({
      ...current,
      relationship_intentions: current.relationship_intentions.includes(value)
        ? current.relationship_intentions.filter((item) => item !== value)
        : [...current.relationship_intentions, value],
    }));
  }

  async function save() {
    if (!supabase || saving) return;
    setSaving(true); setNotice(""); setError(false); setNextHref(null);
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user?.email_confirmed_at) throw new Error("Please verify your email and sign in again.");
      const countryList = splitList(countries, 30);
      const normalizedCountries = normalizeCountryPreferences(countryList);
      if (!normalizedCountries.ok) {
        throw new Error(`"${normalizedCountries.unknown}" is not a recognised country. Use the country name or its two-letter code.`);
      }
      const next = {
        ...preferences,
        preferred_countries: normalizedCountries.codes,
        preferred_languages: splitList(languages, 20),
      };
      if (!Number.isInteger(next.preferred_age_min) || !Number.isInteger(next.preferred_age_max)
        || next.preferred_age_min < 18 || next.preferred_age_max > 120
        || next.preferred_age_min > next.preferred_age_max) {
        throw new Error("Choose a valid age range. The minimum age is 18 and the maximum is 120.");
      }
      if (next.preferred_countries.some((item) => item.length > 80)
        || next.preferred_languages.some((item) => item.length > 80)) {
        throw new Error("Each country or language entry must be 80 characters or fewer.");
      }
      if (next.relationship_intentions.length > 12
        || next.relationship_intentions.some((item) => !intentions.includes(item))) {
        throw new Error("Please choose valid relationship intentions.");
      }
      if (!validateAnswers(answers) || !allCompatibilityQuestionsAnswered(answers)) {
        throw new Error("Answer all six compatibility questions before saving. Nothing was marked complete.");
      }
      const { error: saveError } = await supabase.rpc("joyheart_save_member_compatibility_settings", {
        p_preferences: next,
        p_answers: answers,
      });
      if (saveError) throw saveError;
      const confirmed = await supabase
        .from("member_personality_answers")
        .select("user_id, answers")
        .eq("user_id", user.id)
        .maybeSingle();
      const ownAnswers = readOwnAnswerKeys(user.id, confirmed.data, Boolean(confirmed.error));
      if (ownAnswers.status !== "complete") {
        throw new Error("Your answers could not be confirmed on this account, so they are not marked complete.");
      }
      const [settings, photoRows, launch] = await Promise.all([
        supabase.rpc("joyheart_get_own_profile_private_settings"),
        supabase.from("profile_photos").select("user_id, moderation_status").eq("user_id", user.id),
        supabase.rpc("joyheart_discovery_launch_open"),
      ]);
      const statusRow = Array.isArray(settings.data) ? settings.data[0] : settings.data;
      const ownPhotos = (photoRows.data ?? []).filter((row) => (row as { user_id?: string }).user_id === user.id);
      const statuses = ownPhotos.map((row) => String((row as { moderation_status?: string }).moderation_status ?? ""));
      const launchOpen = !launch.error && typeof launch.data === "boolean" ? launch.data : null;
      const step = nextProfileStep({
        detailsSaved: !settings.error && Boolean(statusRow),
        publicationStatus: settings.error ? null : statusRow?.publication_status ?? "draft",
        photos: countPhotos(photoRows.error ? [] : statuses),
        answeredQuestionKeys: ownAnswers.keys,
        discoveryLaunchOpen: launchOpen,
        compatibilityKnown: true,
        photosKnown: !photoRows.error,
      });
      window.dispatchEvent(new Event("joyheart-own-answers-saved"));
      setNextHref(step.href);
      setNotice(`Saved privately to your account. ${step.message}`);
    } catch (e) {
      setError(true);
      setNotice(e instanceof Error ? e.message : "We couldn't save your settings. Please try again.");
    } finally { setSaving(false); }
  }

  return (
    <section id="profile-compatibility" className="profile-compatibility">
      <header className="profile-compatibility-heading">
        <p className="profile-setup-eyebrow">Your compatibility</p>
        <h2>Help us understand what feels right to you.</h2>
        <p>These answers help guide better matches. Your detailed answers and filters are private to your account.</p>
      </header>
      {loading ? <p className="profile-field-hint" role="status">Loading your private settings…</p> : error && notice ? (
        <div className="profile-form-notice error" role="alert">
          <p>{notice}</p>
          <button className="button button-secondary" type="button" onClick={() => { setNotice(""); setError(false); setAttempt((value) => value + 1); }}>Try again</button>
        </div>
      ) : (
        <>
          <div className="profile-form-section">
            <div className="profile-section-title"><span>06</span><div><h2>Personality and connection</h2><p>There are no right or wrong answers. Choose what feels most like you.</p></div></div>
            <div className="profile-personality-list">
              {questions.map((question, index) => (
                <fieldset className="profile-personality-question" key={question.key}>
                  <legend>{index + 1}. {question.title}</legend>
                  <div className="profile-intention-options">
                    {question.options.map((option) => (
                      <label className={answers[question.key] === option ? "profile-choice selected" : "profile-choice"} key={option}>
                        <input type="radio" name={question.key} value={option} checked={answers[question.key] === option} onChange={() => setAnswers((current) => ({ ...current, [question.key]: option }))} />
                        <span>{option}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>
          </div>
          <div className="profile-form-section">
            <div className="profile-section-title"><span>07</span><div><h2>Your discovery preferences</h2><p>Set the kind of people and places you'd like to discover.</p></div></div>
            <div className="profile-form-grid">
              <div><label htmlFor="pref-age-min">Minimum age</label><input id="pref-age-min" type="number" min="18" max="120" value={preferences.preferred_age_min} onChange={(e) => setPreferences((p) => ({ ...p, preferred_age_min: Number(e.target.value) }))} /></div>
              <div><label htmlFor="pref-age-max">Maximum age</label><input id="pref-age-max" type="number" min="18" max="120" value={preferences.preferred_age_max} onChange={(e) => setPreferences((p) => ({ ...p, preferred_age_max: Number(e.target.value) }))} /></div>
            </div>
            <div className="profile-preference-fields">
              <div className="profile-preference-field">
                <label htmlFor="pref-countries">Preferred countries <small>Optional · leave empty for worldwide</small></label>
                <input id="pref-countries" value={countries} onChange={(e) => setCountries(e.target.value)} maxLength={600} placeholder="Kenya, Uganda, United Kingdom" />
              </div>
              <div className="profile-preference-field">
                <label htmlFor="pref-languages">Languages you'd like to share <small>Optional · separate with commas</small></label>
                <input id="pref-languages" value={languages} onChange={(e) => setLanguages(e.target.value)} maxLength={400} placeholder="English, Swahili, French" />
              </div>
            </div>
            <p className="profile-field-hint">Leave countries empty to discover worldwide. These preferences are private and do not reveal your exact location.</p>
            <label className="profile-visibility-toggle"><input type="checkbox" checked={preferences.discovery_enabled} onChange={(e) => setPreferences((p) => ({ ...p, discovery_enabled: e.target.checked }))} /><span><strong>Allow my profile to appear in discovery when it launches</strong><small>Discovery is currently closed to everyone while safety checks are completed. This preference will be enforced by the server before member recommendations launch.</small></span></label>
            <h3 className="profile-preference-subtitle">Relationship intentions you'd like to meet</h3>
            <div className="profile-intention-options">
              {intentions.map((value) => <label className={preferences.relationship_intentions.includes(value) ? "profile-choice selected" : "profile-choice"} key={value}><input type="checkbox" checked={preferences.relationship_intentions.includes(value)} onChange={() => toggleIntention(value)} /><span>{value}</span></label>)}
            </div>
          </div>
          <button className="button button-primary profile-save-button" type="button" onClick={save} disabled={saving}>{saving ? "Saving your settings…" : "Save compatibility settings"}</button>
          {notice && <p ref={noticeRef} className={error ? "profile-form-notice error" : "profile-form-notice success"} role="status">{notice}{nextHref ? <> <a href={nextHref}>Continue</a></> : null}</p>}
        </>
      )}
    </section>
  );
}
