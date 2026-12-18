import { type NextRequest } from "next/server";
import {
  MEDIA_EVIDENCE_BUCKET,
  UUID,
  adminClient,
  jsonError,
  readStoredObject,
  requireVerifiedUser,
  sameOrigin,
  sha256Hex,
} from "@/app/lib/messaging/conversation-media-server";

export const dynamic = "force-dynamic";

type CopyRow = {
  media_id?: string;
  source_bucket?: string;
  source_path?: string;
  evidence_bucket?: string;
  evidence_path?: string;
  source_sha256?: string;
};

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return jsonError("Cross-origin requests are not allowed.", 403);
  const { id } = await context.params;
  if (!UUID.test(id)) return jsonError("Not found.", 404);
  const { supabase, user } = await requireVerifiedUser();
  if (!user) return jsonError("Please sign in again.", 401);
  const { data: pending, error: pendingError } = await supabase.rpc("joyheart_report_evidence_pending", { p_report_id: id });
  if (pendingError || typeof pending !== "number") return jsonError("Image evidence could not be saved.", 403);
  if (pending === 0) return Response.json({ copied: 0, pending: 0 }, { headers: { "Cache-Control": "no-store" } });

  let admin;
  try { admin = adminClient(); }
  catch { return jsonError("Image evidence could not be saved.", 503); }

  const copyOne = async (row: CopyRow) => {
    if (!row.media_id || !row.source_bucket || !row.source_path || !row.evidence_bucket || !row.evidence_path || !row.source_sha256) return false;
    if (row.evidence_bucket !== MEDIA_EVIDENCE_BUCKET || row.source_path === row.evidence_path) return false;
    const source = await readStoredObject(admin, row.source_bucket, row.source_path);
    if (!source || await sha256Hex(source) !== row.source_sha256) {
      await admin.rpc("joyheart_release_media_evidence_copy", { p_report_id: id, p_media_id: row.media_id });
      return false;
    }
    const uploaded = await admin.storage.from(row.evidence_bucket).upload(row.evidence_path, source, {
      contentType: "image/webp", cacheControl: "0", upsert: true,
    });
    if (uploaded.error) {
      await admin.rpc("joyheart_release_media_evidence_copy", { p_report_id: id, p_media_id: row.media_id });
      return false;
    }
    const copied = await readStoredObject(admin, row.evidence_bucket, row.evidence_path);
    if (!copied || await sha256Hex(copied) !== row.source_sha256) {
      await admin.storage.from(row.evidence_bucket).remove([row.evidence_path]);
      await admin.rpc("joyheart_release_media_evidence_copy", { p_report_id: id, p_media_id: row.media_id });
      return false;
    }
    const { data: finished, error } = await admin.rpc("joyheart_finish_media_evidence_copy", {
      p_report_id: id,
      p_media_id: row.media_id,
      p_sha256_hex: row.source_sha256,
    });
    if (error || (finished !== "complete" && finished !== "already_complete")) {
      await admin.rpc("joyheart_release_media_evidence_copy", { p_report_id: id, p_media_id: row.media_id });
      return false;
    }
    return true;
  };

  const resume = await admin.rpc("joyheart_resume_media_evidence_copy", { p_report_id: id });
  const claim = await admin.rpc("joyheart_claim_media_evidence_copy", { p_report_id: id });
  const rows = [...(Array.isArray(resume.data) ? resume.data : []), ...(Array.isArray(claim.data) ? claim.data : [])] as CopyRow[];
  let copied = 0;
  for (const row of rows) {
    if (await copyOne(row)) copied += 1;
  }
  const again = await supabase.rpc("joyheart_report_evidence_pending", { p_report_id: id });
  return Response.json({
    copied,
    pending: typeof again.data === "number" ? again.data : null,
  }, { headers: { "Cache-Control": "no-store" } });
}
