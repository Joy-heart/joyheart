"use client";

import { useState } from "react";
import StaffSignOut from "@/app/components/staff/StaffSignOut";
import StaffTheme from "@/app/components/staff/StaffTheme";
import { supabase } from "@/app/lib/supabase/client";
import type { StaffConsoleLink } from "@/app/lib/staff/staff-dashboard";

export type MemberReportSummary = {
  id: string;
  reporter_id: string;
  reported_id: string;
  conversation_id: string | null;
  message_id: string | null;
  reason: string;
  status: string;
  created_at: string;
};

type ReportMessage = {
  id: string;
  sender_id: string;
  body: string;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
  read_at: string | null;
};

type OpenedReport = {
  report: MemberReportSummary;
  messages: ReportMessage[];
};

type Revision = {
  message_id: string;
  editor_id: string;
  previous_body: string;
  revised_at: string;
};

type DeletedEvidence = {
  message_id: string;
  sender_id: string;
  original_body: string;
  original_created_at: string;
  deleted_at: string;
};

type ReportImage = {
  media_id: string;
  message_id: string | null;
  width: number | null;
  height: number | null;
  position: number | null;
};

const ROLE_LABELS = { moderator: "Moderator", admin: "Admin", super_admin: "Super Admin" };

export default function StaffReportReview({
  role,
  navigation,
  initialReports,
  initialError,
}: {
  role: keyof typeof ROLE_LABELS;
  navigation: StaffConsoleLink[];
  initialReports: MemberReportSummary[];
  initialError: string | null;
}) {
  const [reports, setReports] = useState(initialReports);
  const [listError, setListError] = useState(initialError);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(initialReports.length === 50);
  const [opened, setOpened] = useState<OpenedReport | null>(null);
  const [opening, setOpening] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [revisions, setRevisions] = useState<Revision[] | null>(null);
  const [deletedEvidence, setDeletedEvidence] = useState<DeletedEvidence[] | null>(null);
  const [evidenceError, setEvidenceError] = useState("");
  const [evidenceLoading, setEvidenceLoading] = useState<"revisions" | "deleted" | null>(null);
  const [reportImages, setReportImages] = useState<ReportImage[]>([]);
  const [imageUrl, setImageUrl] = useState<string | null>(null);

  async function loadMore() {
    const oldest = reports[reports.length - 1];
    if (!supabase || !oldest || loadingMore) return;
    setLoadingMore(true);
    setListError(null);
    const { data, error } = await supabase.rpc("joyheart_list_member_reports", {
      p_before_created_at: oldest.created_at,
      p_before_id: oldest.id,
      p_limit: 50,
    });
    setLoadingMore(false);
    if (error || !Array.isArray(data)) {
      setListError("More reports could not be loaded. Please try again.");
      return;
    }
    const page = data as MemberReportSummary[];
    setHasMore(page.length === 50);
    setReports((current) => {
      const seen = new Set(current.map((report) => report.id));
      return [...current, ...page.filter((report) => !seen.has(report.id))];
    });
  }

  async function openReport(reportId: string) {
    if (!supabase) return;
    setOpening(true);
    setDetailError("");
    setRevisions(null);
    setDeletedEvidence(null);
    setEvidenceError("");
    setReportImages([]);
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    setImageUrl(null);
    const { data, error } = await supabase.rpc("joyheart_open_member_report", { p_report_id: reportId });
    setOpening(false);
    if (error || !data || typeof data !== "object") {
      setOpened(null);
      setDetailError("This report could not be opened.");
      return;
    }
    const payload = data as { report?: MemberReportSummary; messages?: ReportMessage[] };
    if (!payload.report) {
      setOpened(null);
      setDetailError("This report could not be opened.");
      return;
    }
    setOpened({ report: payload.report, messages: payload.messages ?? [] });
    const reportedMessageId = payload.report.message_id;
    if (!reportedMessageId) {
      setReportImages([]);
      return;
    }
    const listed = await supabase.rpc("joyheart_list_report_images", { p_report_id: reportId });
    const images = Array.isArray(listed.data) ? listed.data as ReportImage[] : [];
    setReportImages(images.filter((image) => image.message_id === reportedMessageId));
  }

  async function viewReportImage(reportId: string, mediaId: string) {
    const reportedMessageId = opened?.report.message_id;
    if (!reportedMessageId || !reportImages.some((image) => image.media_id === mediaId && image.message_id === reportedMessageId)) {
      setEvidenceError("This image is not available for your role.");
      return;
    }
    const response = await fetch("/api/staff/reports/" + reportId + "/media/" + mediaId);
    if (!response.ok) {
      setEvidenceError("This image is not available for your role.");
      return;
    }
    const blob = await response.blob();
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    setImageUrl(URL.createObjectURL(blob));
  }

  async function loadRevisions() {
    if (!supabase || !opened) return;
    setEvidenceLoading("revisions");
    setEvidenceError("");
    const { data, error } = await supabase.rpc("joyheart_report_message_revisions", { p_report_id: opened.report.id });
    setEvidenceLoading(null);
    if (error || !Array.isArray(data)) {
      setEvidenceError("Edit history is not available for this role.");
      return;
    }
    setRevisions(data as Revision[]);
  }

  async function loadDeletedEvidence() {
    if (!supabase || !opened || role !== "super_admin") return;
    setEvidenceLoading("deleted");
    setEvidenceError("");
    const { data, error } = await supabase.rpc("joyheart_report_deleted_evidence", { p_report_id: opened.report.id });
    setEvidenceLoading(null);
    if (error || !Array.isArray(data)) {
      setEvidenceError("Deleted-message evidence is limited to a Super Admin.");
      return;
    }
    setDeletedEvidence(data as DeletedEvidence[]);
  }

  return (
    <div className="staff-console">
      <StaffTheme />
      <header className="staff-console-header">
        <a className="staff-console-brand" href="/staff/dashboard">
          <img src="/joyheart-mark.svg" alt="" width="36" height="36" />
          <span>JoyHeart</span>
        </a>
        <p className="staff-console-kicker">Member reports</p>
        <div className="staff-console-account">
          <p>{ROLE_LABELS[role]}</p>
          <StaffSignOut />
        </div>
        <details className="staff-console-drawer">
          <summary>Menu</summary>
          <nav aria-label="Staff menu">
            {navigation.map((item) => (
              <a key={item.href} href={item.href} aria-current={item.current ? "page" : undefined}>{item.label}</a>
            ))}
          </nav>
        </details>
      </header>
      <div className="staff-console-body">
        <aside className="staff-console-sidebar">
          <p>Navigation</p>
          <nav aria-label="Staff">
            {navigation.map((item) => (
              <a key={item.href} href={item.href} aria-current={item.current ? "page" : undefined}>{item.label}</a>
            ))}
          </nav>
        </aside>
        <main className="staff-console-main">
          <section className="staff-console-welcome">
            <p>Safety</p>
            <h1>Member reports</h1>
            <p>You can review only the report and conversation context your role permits.</p>
          </section>
          {listError ? <p className="member-alert" role="status">{listError}</p> : null}
          {reports.length === 0 && !listError ? <section className="staff-console-panel"><p>No member reports have been submitted.</p></section> : null}
          {reports.length > 0 ? (
            <section className="staff-console-panel" aria-label="Report list">
              <h2>Reports</h2>
              <ol>
                {reports.map((report) => (
                  <li key={report.id}>
                    <button type="button" onClick={() => void openReport(report.id)} disabled={opening}>
                      <span>{report.reason}</span>
                    </button>
                    <time>{new Date(report.created_at).toLocaleString()}</time>
                  </li>
                ))}
              </ol>
              {hasMore ? <button className="member-action secondary" type="button" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? "Loading earlier reports…" : "Load earlier reports"}</button> : null}
            </section>
          ) : null}
          {opening ? <p className="staff-console-panel">Opening the report…</p> : null}
          {detailError ? <p className="member-alert" role="status">{detailError}</p> : null}
          {opened ? (
            <section className="staff-console-panel" aria-label="Reported conversation">
              <h2>Reported conversation</h2>
              <p>{opened.report.reason}</p>
              <p>Status: {opened.report.status}</p>
              {opened.messages.length === 0 ? <p>This report is not attached to a conversation.</p> : (
                <ol>
                  {opened.messages.map((message) => (
                    <li key={message.id}>
                      <span>{message.deleted_at ? "This message was deleted" : (message.body ?? "")}</span>
                      <time>{new Date(message.created_at).toLocaleString()}{message.edited_at ? " · edited" : ""}</time>
                    </li>
                  ))}
                </ol>
              )}
              {opened.report.message_id && reportImages.some((image) => image.message_id === opened.report.message_id) ? <div className="staff-report-images">{reportImages.filter((image) => image.message_id === opened.report.message_id).map((image, index) => (
                <button className="member-action secondary" type="button" key={image.media_id} onClick={() => void viewReportImage(opened.report.id, image.media_id)}>Image {index + 1}</button>
              ))}</div> : null}
              {imageUrl ? <div className="chat-viewer" role="dialog" aria-modal="true" aria-label="Report image"><button className="member-action secondary" type="button" onClick={() => { URL.revokeObjectURL(imageUrl); setImageUrl(null); }}>Close</button><img src={imageUrl} alt="" referrerPolicy="no-referrer" /></div> : null}
              {role === "admin" || role === "super_admin" ? (
                <button className="member-action secondary" type="button" onClick={() => void loadRevisions()} disabled={evidenceLoading !== null}>
                  {evidenceLoading === "revisions" ? "Loading edit history…" : "Load edit history"}
                </button>
              ) : <p>Edit history is available to Admins and Super Admins.</p>}
              {role === "super_admin" ? (
                <button className="member-action secondary" type="button" onClick={() => void loadDeletedEvidence()} disabled={evidenceLoading !== null}>
                  {evidenceLoading === "deleted" ? "Loading deleted evidence…" : "Load deleted-message evidence"}
                </button>
              ) : <p>Deleted-message evidence is limited to a Super Admin.</p>}
              {evidenceError ? <p className="member-alert" role="status">{evidenceError}</p> : null}
              {revisions ? (
                revisions.length === 0 ? <p>No earlier versions were stored for this conversation.</p> : (
                  <ol aria-label="Edit history">
                    {revisions.map((revision) => (
                      <li key={`${revision.message_id}-${revision.revised_at}`}>
                        <span>{revision.previous_body}</span>
                        <time>{new Date(revision.revised_at).toLocaleString()}</time>
                      </li>
                    ))}
                  </ol>
                )
              ) : null}
              {deletedEvidence ? (
                deletedEvidence.length === 0 ? <p>No deleted-message evidence is stored for this conversation.</p> : (
                  <ol aria-label="Deleted message evidence">
                    {deletedEvidence.map((item) => (
                      <li key={item.message_id}>
                        <span>{item.original_body}</span>
                        <time>{new Date(item.deleted_at).toLocaleString()}</time>
                      </li>
                    ))}
                  </ol>
                )
              ) : null}
            </section>
          ) : null}
        </main>
      </div>
    </div>
  );
}
