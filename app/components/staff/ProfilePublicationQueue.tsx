"use client";

import { useState } from "react";

export type PendingProfile = {
  profileId: string;
  displayName: string;
  age: number;
  country: string;
  approvedPhotos: number;
  answersComplete: boolean;
  ready: boolean;
};

export default function ProfilePublicationQueue({ initialProfiles }: { initialProfiles: PendingProfile[] }) {
  const [profiles, setProfiles] = useState(initialProfiles);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);

  async function publish(profile: PendingProfile) {
    if (busyId) return;
    setBusyId(profile.profileId);
    setNotice("");
    setFailed(false);
    try {
      const response = await fetch("/api/staff/profiles/publish", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profileId: profile.profileId }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "This profile was not published.");
      setProfiles((current) => current.filter((item) => item.profileId !== profile.profileId));
      setNotice(`${profile.displayName} is published. Discovery still opens only when JoyHeart turns it on.`);
    } catch (error) {
      setFailed(true);
      setNotice(error instanceof Error ? error.message : "This profile was not published.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <main className="staff-review-page">
      <section className="staff-review-shell">
        <div className="staff-review-heading-row">
          <div>
            <p className="staff-review-eyebrow">JoyHeart leadership</p>
            <h1>Profile publication</h1>
            <p className="staff-review-intro">Only an active Admin or Super Admin can publish another member. A moderator cannot. The member must already be waiting for review, with a confirmed account, six compatibility answers, and an approved photo.</p>
          </div>
        </div>
        <p className="staff-review-count" aria-live="polite">{profiles.length} profile{profiles.length === 1 ? "" : "s"} waiting</p>
        {notice && <p className={failed ? "staff-review-notice error" : "staff-review-notice"} role="status">{notice}</p>}
        {profiles.length === 0 ? (
          <div className="staff-review-empty">
            <span aria-hidden="true">♡</span>
            <h2>No profiles waiting</h2>
            <p>There are no other members waiting for publication.</p>
          </div>
        ) : (
          <div className="staff-review-grid">
            {profiles.map((profile) => {
              const ready = profile.ready;
              return (
                <article className="staff-review-card" key={profile.profileId}>
                  <div className="staff-review-card-details">
                    <p><strong>{profile.displayName}</strong></p>
                    <p>Age {profile.age} · {profile.country}</p>
                    <p>{ready ? "Approved photo and compatibility answers are present." : "Not ready. Publication will be refused until an approved photo and all six answers are present."}</p>
                    <button type="button" onClick={() => void publish(profile)} disabled={Boolean(busyId) || !ready}>
                      {busyId === profile.profileId ? "Publishing…" : "Publish profile"}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
