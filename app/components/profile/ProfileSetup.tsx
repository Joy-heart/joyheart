"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/app/lib/supabase/client";
import ProfilePhotoUpload from "@/app/components/profile/ProfilePhotoUpload";
import { ISO_COUNTRIES } from "@/app/lib/locations/countries";
import { regionsForCountry, validateRegion } from "@/app/lib/locations/regions";
import { describeProfileSaveError, describeReviewSubmitError, profileDetailsSavedNotice, saveMemberProfile } from "@/app/lib/profile/profile-save";
import { completionChecklist, countPhotos, moveToProfileStep, nextProfileStep, onboardingDestination, type PhotoCounts } from "@/app/lib/profile/completion";
import { readOwnAnswerKeys } from "@/app/lib/profile/own-answers";

type Profile = {
  display_name: string;
  country: string;
  region?: string | null;
  city: string | null;
  bio: string;
  gender: string;
  seeking: string;
  relationship_intention: string;
  interests: string[];
  explore_interests: string[];
  publication_status: string;
};

const intentionOptions = [
  "Long-term relationship",
  "Serious relationship",
  "Marriage-minded",
  "Life partner",
  "Friendship first",
  "Short-term dating",
  "Short-term fun",
  "Casual dating",
  "Open to exploring",
];

const interestOptions = [
  "Travel", "Music", "Faith", "Family", "Cooking", "Fitness", "Reading",
  "Nature", "Movies", "Business", "Art", "Learning", "Volunteering", "Sports",
  "Culture", "Adventure",
];

export default function ProfileSetup({ initialProfile }: { initialProfile: Profile | null }) {
  const [displayName, setDisplayName] = useState(initialProfile?.display_name ?? "");
  const [countryCode, setCountryCode] = useState(initialProfile?.country ?? "");
  const [region, setRegion] = useState(initialProfile?.region ?? "");
  const [city, setCity] = useState(initialProfile?.city ?? "");
  const [aboutMe, setAboutMe] = useState(initialProfile?.bio ?? "");
  const [gender, setGender] = useState(initialProfile?.gender ?? "");
  const [seeking, setSeeking] = useState(initialProfile?.seeking ?? "");
  const [intention, setIntention] = useState(initialProfile?.relationship_intention ?? "");
  const [interests, setInterests] = useState<string[]>(initialProfile?.interests ?? []);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);
  const [savedStatus, setSavedStatus] = useState(initialProfile?.publication_status ?? "draft");
  const [profileSaved, setProfileSaved] = useState(Boolean(initialProfile));
  const [photos, setPhotos] = useState<PhotoCounts>(countPhotos([]));
  const [photosKnown, setPhotosKnown] = useState(!initialProfile);
  const [answerKeys, setAnswerKeys] = useState<string[]>([]);
  const [answersKnown, setAnswersKnown] = useState(true);
  const [launchOpen, setLaunchOpen] = useState<boolean | null>(null);
  const [journeyHref, setJourneyHref] = useState<string | null>(null);
  const noticeRef = useRef<HTMLParagraphElement | null>(null);

  const regionOptions = useMemo(() => regionsForCountry(countryCode), [countryCode]);
  const selectedCountry = useMemo(
    () => ISO_COUNTRIES.find(([code]) => code === countryCode)?.[1] ?? "",
    [countryCode],
  );
  const step = nextProfileStep({
    detailsSaved: profileSaved,
    publicationStatus: profileSaved ? savedStatus : null,
    photos,
    answeredQuestionKeys: answerKeys,
    discoveryLaunchOpen: launchOpen,
    compatibilityKnown: answersKnown,
    photosKnown,
  });
  const checklist = completionChecklist({
    detailsSaved: profileSaved,
    publicationStatus: profileSaved ? savedStatus : null,
    photos,
    answeredQuestionKeys: answerKeys,
    discoveryLaunchOpen: launchOpen,
    compatibilityKnown: answersKnown,
    photosKnown,
  });
  const remaining = checklist.filter((item) => !item.done);

  // Keep the callbacks passed to ProfilePhotoUpload stable. Its refresh effect
  // depends on onCounts, so an inline callback here would retrigger photo
  // loading after every parent render and repeatedly create signed previews.
  const handlePhotoCounts = useCallback((counts: PhotoCounts) => {
    setPhotos(counts);
    setPhotosKnown(true);
  }, []);

  const handlePhotoUploaded = useCallback((counts: PhotoCounts) => {
    const next = nextProfileStep({
      detailsSaved: true,
      publicationStatus: savedStatus,
      photos: counts,
      answeredQuestionKeys: answersKnown ? answerKeys : [],
      discoveryLaunchOpen: launchOpen,
      compatibilityKnown: answersKnown,
      photosKnown: true,
    });
    setJourneyHref(onboardingDestination(next));
  }, [savedStatus, answersKnown, answerKeys, launchOpen]);

  useEffect(() => {
    if (journeyHref && !failed) {
      moveToProfileStep(journeyHref);
      return;
    }
    if (notice && failed) noticeRef.current?.scrollIntoView({ block: "center" });
  }, [journeyHref, notice, failed]);

  useEffect(() => {
    if (!supabase || !profileSaved) return;
    let active = true;
    async function loadOwnAnswers() {
      const { data: { user }, error: authError } = await supabase!.auth.getUser();
      if (!active) return;
      if (authError || !user) {
        setAnswerKeys([]);
        setAnswersKnown(false);
        return;
      }
      const answers = await supabase!
        .from("member_personality_answers")
        .select("user_id, answers")
        .eq("user_id", user.id)
        .maybeSingle();
      if (!active) return;
      const read = readOwnAnswerKeys(user.id, answers.data, Boolean(answers.error));
      if (read.status === "unknown") {
        setAnswerKeys([]);
        setAnswersKnown(false);
        return;
      }
      setAnswerKeys(read.keys);
      setAnswersKnown(true);
    }
    void (async () => {
      const launch = await supabase!.rpc("joyheart_discovery_launch_open");
      if (!active) return;
      if (!launch.error && typeof launch.data === "boolean") setLaunchOpen(launch.data);
      await loadOwnAnswers();
    })();
    function refreshAnswers() {
      void loadOwnAnswers();
    }
    window.addEventListener("joyheart-own-answers-saved", refreshAnswers);
    return () => {
      active = false;
      window.removeEventListener("joyheart-own-answers-saved", refreshAnswers);
    };
  }, [profileSaved]);

  function toggleInterest(value: string) {
    setInterests((current) =>
      current.includes(value)
        ? current.filter((item) => item !== value)
        : current.length >= 20 ? current : [...current, value],
    );
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    setFailed(false);
    setJourneyHref(null);

    if (!supabase) {
      setFailed(true);
      setJourneyHref(null);
      setNotice("Profile saving is temporarily unavailable. Please try again later.");
      return;
    }
    if (displayName.trim().length < 2 || displayName.trim().length > 40) {
      setFailed(true);
      setNotice("Your display name must be between 2 and 40 characters.");
      return;
    }
    if (!/^[A-Z]{2}$/.test(countryCode)) {
      setFailed(true);
      setNotice("Please choose your country.");
      return;
    }
    const regionResult = validateRegion(countryCode, region);
    if (!regionResult.ok) {
      setFailed(true);
      setNotice(regionResult.message);
      return;
    }
    if (city.trim().length > 80) {
      setFailed(true);
      setNotice("City or town must be 80 characters or fewer.");
      return;
    }
    if (!gender || !seeking) {
      setFailed(true);
      setNotice("Please choose your gender and who you would like to meet.");
      return;
    }
    if (!intention) {
      setFailed(true);
      setNotice("Please choose what kind of connection you are looking for.");
      return;
    }

    setBusy(true);
    try {
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError || !user?.email_confirmed_at) {
        throw new Error("Please verify your email and sign in again.");
      }

      const editableFields = {
        display_name: displayName.trim(),
        country: countryCode,
        region: regionResult.ok ? regionResult.value : null,
        city: city.trim() || null,
        bio: aboutMe.trim(),
        gender,
        seeking,
        relationship_intention: intention,
        interests,
      };

      const saved = await saveMemberProfile(supabase, user.id, editableFields);
      const next = nextProfileStep({
        detailsSaved: true,
        publicationStatus: savedStatus,
        photos,
        answeredQuestionKeys: answersKnown ? answerKeys : [],
        discoveryLaunchOpen: launchOpen,
        compatibilityKnown: answersKnown,
        photosKnown,
      });
      setProfileSaved(true);
      setFailed(false);
      setJourneyHref(photosKnown ? onboardingDestination(next) : null);
      setNotice(profileDetailsSavedNotice({
        hadProfile: saved.hadProfile,
        recoveredDuplicate: saved.recoveredDuplicate,
        regionStored: saved.regionStored,
        publicationStatus: savedStatus,
      }));
    } catch (error) {
      setFailed(true);
      setJourneyHref(null);
      setNotice(describeProfileSaveError(error));
    } finally {
      setBusy(false);
    }
  }

  async function submitForReview() {
    if (!supabase || busy) return;
    setBusy(true);
    setFailed(false);
    setNotice("");
    try {
      const ready = nextProfileStep({
        detailsSaved: profileSaved,
        publicationStatus: savedStatus,
        photos,
        answeredQuestionKeys: answersKnown ? answerKeys : [],
        discoveryLaunchOpen: launchOpen,
        compatibilityKnown: answersKnown,
      });
      if (savedStatus === "draft" && ready.id !== "submit-review") {
        throw new Error("Finish the missing steps before submitting. Photos still in review can be submitted, but every compatibility question is required.");
      }
      if (photos.pending + photos.approved < 1) {
        throw new Error("Upload a photo before submitting your profile for review.");
      }
      if (!answersKnown) {
        throw new Error("Your compatibility answers could not be checked, so nothing was submitted.");
      }
      if (ready.id === "compatibility" || ready.id === "compatibility-unknown") {
        throw new Error("Complete the compatibility questions before submitting your profile for review.");
      }
      const { data, error } = await supabase.rpc("joyheart_submit_profile_for_review");
      if (error) throw new Error(describeReviewSubmitError(error.message));
      const status = typeof data === "string" ? data : "pending_review";
      if (status === "published") {
        setSavedStatus("published");
        setNotice("Your profile is published. You can now discover members.");
      } else if (status === "photo_pending") {
        // Database leaves the profile as draft while the photo is pending.
        // Do not store the RPC outcome as the publication status, so the
        // Submit button remains available for resubmission after approval.
        setNotice("Your photo is still being reviewed. Your profile will not be published until at least one photo is approved.");
      } else if (status === "not_ready") {
        // Database leaves the profile as draft when required details are incomplete.
        // Keep the Submit button available so the member can retry after completing them.
        setNotice("Please check and complete your profile details and compatibility answers, then submit again.");
      } else if (status === "pending_review") {
        setSavedStatus("pending_review");
        setNotice("Submitted for review. You are not discoverable until JoyHeart publishes your profile and at least one photo is approved.");
      } else {
        setNotice("We could not confirm the submission outcome. Your profile remains a draft — please try again.");
      }
    } catch (error) {
      setFailed(true);
      setNotice(error instanceof Error ? error.message : "We could not submit your profile.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="profile-setup-page">
      <section className="profile-setup-shell" aria-labelledby="profile-setup-title">
        <div className="profile-setup-heading">
          <p className="profile-setup-eyebrow">Your JoyHeart profile</p>
          <h1 id="profile-setup-title">Let people meet the real you.</h1>
          <p>Share a little about yourself and the kind of connection you hope to find. You control what appears on your profile.</p>
        </div>

        <div className="profile-privacy-note">
          <span aria-hidden="true">♡</span>
          <p><strong>Your privacy matters.</strong> Your exact date of birth, email address and private account details are never shown on your member profile.</p>
        </div>

        <form id="profile-details" className="profile-setup-form" onSubmit={save}>
          <div className="profile-form-section">
            <div className="profile-section-title"><span>01</span><div><h2>Basic details</h2><p>Choose how other members will know you.</p></div></div>
            <label htmlFor="profile-display-name">Display name <em>Required</em></label>
            <input id="profile-display-name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} minLength={2} maxLength={40} required placeholder="Your first name or chosen name" />
            <div className="profile-form-grid">
              <div>
                <label htmlFor="profile-country">Country <em>Required</em></label>
                <select id="profile-country" value={countryCode} onChange={(event) => { setCountryCode(event.target.value); setRegion(""); }} required>
                  <option value="">Choose your country</option>
                  {ISO_COUNTRIES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="profile-region">Region, state or county <small>Optional</small></label>
                {regionOptions.length > 0 ? (
                  <select id="profile-region" value={region} onChange={(event) => setRegion(event.target.value)}>
                    <option value="">No region selected</option>
                    {regionOptions.map((name) => <option key={name} value={name}>{name}</option>)}
                  </select>
                ) : (
                  <input id="profile-region" value={region} onChange={(event) => setRegion(event.target.value)} maxLength={80} placeholder="Optional region, state or county" />
                )}
              </div>
              <div>
                <label htmlFor="profile-city">City or town <small>Optional</small></label>
                <input id="profile-city" value={city} onChange={(event) => setCity(event.target.value)} maxLength={80} placeholder="Your city or town" />
              </div>
            </div>
            {selectedCountry && <p className="profile-field-hint">Country selected: {selectedCountry}. Only this broad location is used. Your exact address and GPS are never requested. Leaving region and city empty is allowed. Discovery stays worldwide unless you add a location filter.</p>}
          </div>

          <div className="profile-form-section">
            <div className="profile-section-title"><span>02</span><div><h2>About your match preferences</h2><p>These details help us show compatible people.</p></div></div>
            <div className="profile-form-grid">
              <div>
                <label htmlFor="profile-gender">I identify as <em>Required</em></label>
                <select id="profile-gender" value={gender} onChange={(event) => setGender(event.target.value)} required>
                  <option value="">Choose an option</option>
                  <option value="Woman">Woman</option>
                  <option value="Man">Man</option>
                  <option value="Non-binary">Non-binary</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </div>
              <div>
                <label htmlFor="profile-seeking">I would like to meet <em>Required</em></label>
                <select id="profile-seeking" value={seeking} onChange={(event) => setSeeking(event.target.value)} required>
                  <option value="">Choose an option</option>
                  <option value="Men">Men</option>
                  <option value="Women">Women</option>
                  <option value="Everyone">Everyone (all gender identities)</option>
                </select>
              </div>
            </div>
          </div>

          <div className="profile-form-section">
            <div className="profile-section-title"><span>03</span><div><h2>What are you looking for?</h2><p>Choose the intention that feels right for you.</p></div></div>
            <div className="profile-intention-options">
              {intentionOptions.map((option) => (
                <label className={intention === option ? "profile-choice selected" : "profile-choice"} key={option}>
                  <input type="radio" name="relationship-intention" value={option} checked={intention === option} onChange={() => setIntention(option)} />
                  <span>{option}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="profile-form-section">
            <div className="profile-section-title"><span>04</span><div><h2>Your interests</h2><p>Select up to 20 things you enjoy.</p></div></div>
            <div className="profile-interest-list">
              {interestOptions.map((interest) => (
                <label className={interests.includes(interest) ? "profile-interest selected" : "profile-interest"} key={interest}>
                  <input type="checkbox" checked={interests.includes(interest)} onChange={() => toggleInterest(interest)} />
                  <span>{interest}</span>
                </label>
              ))}
            </div>
            <p className="profile-field-hint">{interests.length} of 20 selected</p>
          </div>

          <div className="profile-form-section">
            <div className="profile-section-title"><span>05</span><div><h2>Introduce yourself</h2><p>A few genuine words help start a conversation.</p></div></div>
            <label htmlFor="profile-about">About me <small>Optional</small></label>
            <textarea id="profile-about" value={aboutMe} onChange={(event) => setAboutMe(event.target.value)} maxLength={500} rows={5} placeholder="What do you enjoy? What matters most to you? What would you like someone to know?" />
            <p className="profile-field-hint">{aboutMe.length} of 500 characters</p>
          </div>

          <div id="profile-photos">
            <ProfilePhotoUpload
              profileReady={profileSaved}
              onCounts={handlePhotoCounts}
              onUploaded={handlePhotoUploaded}
            />
          </div>

          {notice && <p ref={noticeRef} className={failed ? "profile-form-notice error" : "profile-form-notice success"} role="status">{notice}</p>}
          <button className="button button-primary profile-save-button" type="submit" disabled={busy}>
            {busy ? "Saving your profile…" : "Save profile details"}
          </button>
          <section id="profile-review" className="profile-photo-next" aria-label="Profile completion">
            <span aria-hidden="true">♡</span>
            <div>
              <strong>{step.title}</strong>
              <p>{step.message}</p>
              {remaining.length > 0 ? <p>Still to finish: {remaining.map((item) => item.label).join(", ")}.</p> : <p>Every required step on this page is complete. Saving changes does not publish your profile.</p>}
              <ul>
                {checklist.map((item) => <li key={item.id}>{item.done ? "Done" : "Not yet"} — {item.label}{item.note ? ` (${item.note})` : ""}</li>)}
              </ul>
              {savedStatus === "draft" && profileSaved && (
                <button className="button button-secondary" type="button" onClick={() => void submitForReview()} disabled={busy}>Submit profile</button>
              )}
              {step.href === "/discover" && <p><a href="/discover">Open Discovery</a></p>}
            </div>
          </section>
          <p className="profile-draft-note">Saving stays on this page. Other members only see a published profile and approved photos. You are not discoverable just because details were saved.</p>
          {savedStatus === "published" && <p className="profile-draft-note">Your current profile is published. Saving changes here does not change its publication status.</p>}
        </form>
      </section>
    </main>
  );
}
