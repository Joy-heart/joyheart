"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/app/lib/supabase/client";
import ProfilePhotoUpload from "@/app/components/profile/ProfilePhotoUpload";
import { describeProfileSaveError, PROFILE_SAVE_RETURNING, profileSaveDestination } from "@/app/lib/profile/profile-save";

type Profile = {
  display_name: string;
  country: string;
  city: string | null;
  bio: string;
  gender: string;
  seeking: string;
  relationship_intention: string;
  interests: string[];
  explore_interests: string[];
  publication_status: string;
};

const countries = [
  ["KE", "Kenya"], ["UG", "Uganda"], ["TZ", "Tanzania"], ["RW", "Rwanda"], ["NG", "Nigeria"],
  ["GH", "Ghana"], ["ZA", "South Africa"], ["ET", "Ethiopia"], ["US", "United States"],
  ["GB", "United Kingdom"], ["CA", "Canada"], ["AU", "Australia"], ["NZ", "New Zealand"],
  ["IE", "Ireland"], ["DE", "Germany"], ["FR", "France"], ["NL", "Netherlands"],
  ["SE", "Sweden"], ["NO", "Norway"], ["CH", "Switzerland"], ["AE", "United Arab Emirates"],
  ["SA", "Saudi Arabia"], ["IN", "India"], ["PK", "Pakistan"], ["PH", "Philippines"],
  ["BR", "Brazil"], ["MX", "Mexico"], ["JP", "Japan"], ["SG", "Singapore"],
] as const;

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
  const noticeRef = useRef<HTMLParagraphElement | null>(null);

  const selectedCountry = useMemo(
    () => countries.find(([code]) => code === countryCode)?.[1] ?? "",
    [countryCode],
  );

  useEffect(() => {
    if (!notice) return;
    noticeRef.current?.scrollIntoView({ block: "center" });
  }, [notice]);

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

    if (!supabase) {
      setFailed(true);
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
        city: city.trim() || null,
        bio: aboutMe.trim(),
        gender,
        seeking,
        relationship_intention: intention,
        interests,
      };

      // Keep INSERT and UPDATE explicit so column-scoped UPDATE grants do not
      // require members to update user_id or protected moderation fields.
      const { data: existingProfile, error: lookupError } = await supabase
        .from("profiles")
        .select("user_id")
        .eq("user_id", user.id)
        .maybeSingle();
      if (lookupError) throw lookupError;

      const saveResult = existingProfile
        ? await supabase.from("profiles").update(editableFields).eq("user_id", user.id).select(PROFILE_SAVE_RETURNING)
        : await supabase.from("profiles").insert({ user_id: user.id, ...editableFields }).select(PROFILE_SAVE_RETURNING);

      if (saveResult.error) throw saveResult.error;
      const savedRow = Array.isArray(saveResult.data) ? saveResult.data[0] : saveResult.data;
      if (!savedRow || savedRow.user_id !== user.id) {
        throw new Error("The profile was not saved. Please try again.");
      }
      setSavedStatus(initialProfile?.publication_status ?? "draft");
      setProfileSaved(true);
      const destination = profileSaveDestination(Boolean(existingProfile));
      if (destination) {
        setNotice("Your profile is saved. Photos still waiting for safety review stay hidden. Opening Discovery.");
        window.location.assign(destination);
        return;
      }
      setNotice("Changes saved.");
    } catch (error) {
      setFailed(true);
      setNotice(describeProfileSaveError(error));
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

        <form className="profile-setup-form" onSubmit={save} noValidate>
          <div className="profile-form-section">
            <div className="profile-section-title"><span>01</span><div><h2>Basic details</h2><p>Choose how other members will know you.</p></div></div>
            <label htmlFor="profile-display-name">Display name <em>Required</em></label>
            <input id="profile-display-name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} minLength={2} maxLength={40} required placeholder="Your first name or chosen name" />
            <div className="profile-form-grid">
              <div>
                <label htmlFor="profile-country">Country <em>Required</em></label>
                <select id="profile-country" value={countryCode} onChange={(event) => setCountryCode(event.target.value)} required>
                  <option value="">Choose your country</option>
                  {countries.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="profile-city">City <small>Optional</small></label>
                <input id="profile-city" value={city} onChange={(event) => setCity(event.target.value)} maxLength={80} placeholder="Your city" />
              </div>
            </div>
            {selectedCountry && <p className="profile-field-hint">Country selected: {selectedCountry}. Your exact address is never requested.</p>}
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

          <ProfilePhotoUpload profileReady={profileSaved} />

          <button className="button button-primary profile-save-button" type="submit" disabled={busy}>
            {busy ? "Saving your profile…" : "Save profile details"}
          </button>
          {notice && <p ref={noticeRef} className={failed ? "profile-form-notice error" : "profile-form-notice success"} role={failed ? "alert" : "status"}>{notice}</p>}
          <p className="profile-draft-note">The first time these required details save, you go to Discovery. Later edits stay on this page. Other members only see a published profile and approved photos.</p>
          {savedStatus === "published" && <p className="profile-draft-note">Your current profile is published. Saving changes here does not change its publication status.</p>}
        </form>
      </section>
    </main>
  );
}
