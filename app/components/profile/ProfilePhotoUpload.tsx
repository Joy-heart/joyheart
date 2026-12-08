"use client";

import { ChangeEvent, useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/app/lib/supabase/client";

type PhotoRow = {
  id: string;
  storage_path: string;
  mime_type: string;
  file_size_bytes: number;
  moderation_status: "pending" | "approved" | "rejected" | "removed";
  review_reason: string | null;
  created_at: string;
};
type PhotoPreview = PhotoRow & { previewUrl: string | null };

const BUCKET = "joyheart-profile-photos";
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_PHOTOS = 5;
const SIGNED_URL_TTL_SECONDS = 60 * 60;

function formatSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function uploadPhoto(file: File, idempotencyKey: string, onProgress: (percent: number) => void) {
  return new Promise<{ photoId: string; moderationStatus: string }>((resolve, reject) => {
    const body = new FormData();
    body.set("photo", file);
    const request = new XMLHttpRequest();
    request.open("POST", "/api/profile-photos");
    request.withCredentials = true;
    request.timeout = 90_000;
    request.setRequestHeader("Accept", "application/json");
    request.setRequestHeader("Idempotency-Key", idempotencyKey);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
    };
    request.onerror = () => reject(new Error("Connection interrupted. Check your internet and retry the upload."));
    request.ontimeout = () => reject(new Error("The upload took too long. Please retry when your connection is stable."));
    request.onabort = () => reject(new Error("The upload was cancelled."));
    request.onload = () => {
      let result: Record<string, unknown> = {};
      try {
        result = typeof request.responseText === "string" ? JSON.parse(request.responseText) : {};
      } catch { /* handled by the fallback message below */ }
      if (request.status < 200 || request.status >= 300) {
        reject(new Error(typeof result.error === "string" ? result.error : "The photo could not be uploaded."));
        return;
      }
      if (result.success !== true || typeof result.photoId !== "string") {
        reject(new Error("The server did not confirm the photo upload. Refresh your photos before retrying."));
        return;
      }
      onProgress(100);
      resolve({ photoId: result.photoId, moderationStatus: String(result.moderationStatus ?? "pending") });
    };
    request.send(body);
  });
}

export default function ProfilePhotoUpload({ profileReady }: { profileReady: boolean }) {
  const [photos, setPhotos] = useState<PhotoPreview[]>([]);
  const [loading, setLoading] = useState(profileReady);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStage, setUploadStage] = useState("");
  const [retryFile, setRetryFile] = useState<File | null>(null);
  const [retryUploadId, setRetryUploadId] = useState<string | null>(null);
  const refreshInFlight = useRef(false);

  const refresh = useCallback(async (showLoading = true) => {
    if (!supabase || !profileReady || refreshInFlight.current) return;
    refreshInFlight.current = true;
    if (showLoading) setLoading(true);
    try {
      const { data, error } = await supabase.from("profile_photos")
        .select("id,storage_path,mime_type,file_size_bytes,moderation_status,review_reason,created_at")
        .order("created_at", { ascending: false });
      if (error) throw error;
      const rows = (data ?? []) as PhotoRow[];
      const previews = await Promise.all(rows.map(async (photo) => {
        // Owner-only Storage RLS permits private previews of pending and rejected photos.
        const { data: signed, error: signedError } = await supabase.storage.from(BUCKET)
          .createSignedUrl(photo.storage_path, SIGNED_URL_TTL_SECONDS);
        return { ...photo, previewUrl: signedError ? null : signed?.signedUrl ?? null };
      }));
      setPhotos(previews);
    } catch {
      setFailed(true);
      setNotice("We could not refresh your private photo previews. Please try again.");
    } finally {
      refreshInFlight.current = false;
      if (showLoading) setLoading(false);
    }
  }, [profileReady]);

  useEffect(() => { void refresh(); }, [refresh]);

  // Renew private preview URLs when a member returns to the page, before they expire.
  useEffect(() => {
    const refreshVisiblePhotos = () => {
      if (document.visibilityState === "visible") void refresh(false);
    };
    window.addEventListener("focus", refreshVisiblePhotos);
    document.addEventListener("visibilitychange", refreshVisiblePhotos);
    return () => {
      window.removeEventListener("focus", refreshVisiblePhotos);
      document.removeEventListener("visibilitychange", refreshVisiblePhotos);
    };
  }, [refresh]);

  async function upload(file: File, existingUploadId?: string) {
    setNotice("");
    setFailed(false);
    if (!supabase) { setFailed(true); setNotice("Photo uploads are temporarily unavailable."); return; }
    if (!profileReady) { setFailed(true); setNotice("Save your basic profile details first, then add your photo."); return; }
    if (photos.filter((photo) => photo.moderation_status !== "removed").length >= MAX_PHOTOS) {
      setFailed(true); setNotice("You can add up to five active photos. Remove one before adding another."); return;
    }
    if (!file.type || !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size < 1 || file.size > MAX_BYTES) {
      setFailed(true); setNotice("Choose a valid JPG, PNG or WebP photo smaller than 5 MB."); return;
    }

    const uploadId = existingUploadId ?? crypto.randomUUID();
    setBusy(true);
    setRetryFile(file);
    setRetryUploadId(uploadId);
    setUploadProgress(0);
    setUploadStage("Uploading your photo…");
    try {
      const uploaded = await uploadPhoto(file, uploadId, (percent) => {
        setUploadProgress(percent);
        if (percent >= 100) setUploadStage("Securing and processing your photo…");
      });
      setRetryFile(null);
      setRetryUploadId(null);
      setUploadStage("");
      setNotice(uploaded.moderationStatus === "approved"
        ? "Your photo is uploaded and approved."
        : uploaded.moderationStatus === "rejected"
          ? "This photo has already been reviewed. Check the review note below."
          : uploaded.moderationStatus === "removed"
            ? "This earlier upload was already removed. Choose a photo to upload again."
            : "Your photo was securely processed and uploaded privately. It is now waiting for JoyHeart's safety review.");
      await refresh(false);
    } catch (error) {
      setFailed(true);
      setUploadStage("");
      setNotice(error instanceof Error && error.message ? error.message : "We could not upload that photo. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) await upload(file);
  }

  async function removePhoto(photo: PhotoPreview) {
    if (!supabase || busy) return;
    if (!window.confirm("Remove this photo from your JoyHeart profile?")) return;
    setBusy(true); setNotice(""); setFailed(false);
    try {
      const response = await fetch(`/api/profile-photos/${encodeURIComponent(photo.id)}`, {
        method: "DELETE", credentials: "same-origin", headers: { Accept: "application/json" },
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok && response.status !== 202) throw new Error(result.error || "The photo could not be removed.");
      setPhotos((current) => current.filter((item) => item.id !== photo.id));
      setNotice(result.cleanupPending
        ? "Your photo is no longer visible. Its private storage object is queued for cleanup."
        : "Your photo has been removed.");
    } catch (error) {
      setFailed(true);
      setNotice(error instanceof Error && error.message ? error.message : "We could not remove that photo. Please try again.");
    } finally { setBusy(false); }
  }

  const activeCount = photos.filter((photo) => photo.moderation_status !== "removed").length;
  const canAddPhoto = profileReady && !busy && activeCount < MAX_PHOTOS;
  return (
    <section className="profile-photo-uploader" aria-labelledby="profile-photo-title">
      <div className="profile-photo-uploader-heading">
        <div className="profile-photo-icon" aria-hidden="true">♡</div>
        <div>
          <h3 id="profile-photo-title">Your profile photos</h3>
          <p>Add up to five clear photos of yourself. JPG, PNG or WebP, up to 5 MB each.</p>
        </div>
      </div>
      {!profileReady && <p className="profile-photo-help">Save your basic profile details above before adding a photo.</p>}
      <label className={`profile-photo-upload-button${!canAddPhoto ? " disabled" : ""}`}>
        <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handleFileChange} disabled={!canAddPhoto} />
        <span aria-hidden="true">＋</span>{busy ? "Uploading…" : "Choose a photo"}
      </label>
      <p className="profile-photo-help">Photos are securely decoded and re-encoded before entering private storage. Only you and authorised safety reviewers can access them before approval.</p>
      {busy && (
        <div className="profile-photo-progress" aria-live="polite">
          <p>{uploadStage}</p>
          <progress max="100" value={uploadProgress} aria-label="Photo upload progress" />
          <span>{uploadProgress}%</span>
        </div>
      )}
      {loading && <p className="profile-photo-help">Loading your photos…</p>}
      {photos.length > 0 && <ul className="profile-photo-list">
        {photos.map((photo) => (
          <li key={photo.id}>
            {photo.previewUrl
              ? <img className="profile-photo-thumbnail" src={photo.previewUrl} alt="Your uploaded profile photo" referrerPolicy="no-referrer" />
              : <div className="profile-photo-file-icon" aria-hidden="true">▧</div>}
            <div className="profile-photo-file-details">
              <strong>{formatSize(photo.file_size_bytes)}</strong>
              <span>{photo.moderation_status === "pending" ? "Waiting for safety review" : photo.moderation_status === "approved" ? "Approved" : photo.moderation_status === "rejected" ? "Needs an update" : "Removed"}</span>
              {photo.moderation_status === "rejected" && photo.review_reason && <span>Review note: {photo.review_reason}</span>}
            </div>
            {photo.moderation_status !== "removed" && <button type="button" onClick={() => void removePhoto(photo)} disabled={busy} aria-label="Remove photo">Remove</button>}
          </li>
        ))}
      </ul>}
      {failed && retryFile && !busy && (
        <button type="button" className="profile-photo-retry" onClick={() => retryUploadId && void upload(retryFile, retryUploadId)}>Retry photo upload</button>
      )}
      {notice && <p className={failed ? "profile-form-notice error" : "profile-form-notice success"} role="status">{notice}</p>}
      <p className="profile-photo-count">{activeCount} of {MAX_PHOTOS} active photos</p>
    </section>
  );
}
