import { createRoot } from "react-dom/client";
import ProfileSetup from "@/app/components/profile/ProfileSetup";
import ProfileCompatibility from "@/app/components/profile/ProfileCompatibility";
import DiscoveryExperience from "@/app/components/discover/DiscoveryExperience";

type SavedProfile = {
  display_name: string;
  country: string;
  region?: string | null;
  city: string | null;
  bio: string;
  gender: string;
  seeking: string;
  relationship_intention: string;
  interests: string[];
  publication_status: string;
};

function savedProfile(): SavedProfile | null {
  try {
    const stored = JSON.parse(sessionStorage.getItem("joyheart-mock-db-v1") || "");
    const profile = stored?.profile;
    if (!profile || typeof profile.display_name !== "string") return null;
    return {
      display_name: profile.display_name,
      country: String(profile.country || ""),
      region: profile.region ?? null,
      city: profile.city ?? null,
      bio: String(profile.bio || ""),
      gender: String(profile.gender || ""),
      seeking: String(profile.seeking || ""),
      relationship_intention: String(profile.relationship_intention || ""),
      interests: Array.isArray(profile.interests) ? profile.interests : [],
      publication_status: String(profile.publication_status || "draft"),
    };
  } catch {
    return null;
  }
}

const view = new URLSearchParams(window.location.search).get("view");
const root = document.getElementById("root");
if (!root) throw new Error("Missing test root");

createRoot(root).render(
  view === "discover"
    ? <DiscoveryExperience />
    : <>
        <ProfileSetup initialProfile={savedProfile()} />
        <div className="profile-setup-page">
          <section className="profile-setup-shell">
            <ProfileCompatibility />
          </section>
        </div>
      </>,
);
