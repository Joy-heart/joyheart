"use client";

import { FormEvent, useState } from "react";
import { supabase } from "@/app/lib/supabase/client";

export type StaffAssignment = {
  user_id: string;
  email: string;
  role: "super_admin" | "admin" | "moderator";
  is_active: boolean;
  appointed_at: string;
};

export type StaffAuditEntry = {
  id: number;
  actor_email: string | null;
  target_email: string | null;
  action: string;
  previous_role: string | null;
  new_role: string | null;
  previous_active: boolean | null;
  new_active: boolean | null;
  created_at: string;
};

const roles = ["moderator", "admin", "super_admin"] as const;

function staffError(message: string) {
  if (message.includes("JOYHEART_LAST_SUPER_ADMIN")) return "The last active Super Admin cannot be removed, deactivated, or demoted.";
  if (message.includes("JOYHEART_SUPER_ADMIN_REQUIRED")) return "Only an active Super Admin can manage staff roles.";
  if (message.includes("JOYHEART_STAFF_ACCOUNT_NOT_FOUND")) return "No JoyHeart account was found for that email address.";
  if (message.includes("JOYHEART_STAFF_ACCOUNT_INELIGIBLE")) return "That account must be verified, and it cannot be deleted or banned.";
  if (message.includes("JOYHEART_INVALID_STAFF_ROLE")) return "Choose moderator, admin, or super admin.";
  if (message.includes("JOYHEART_STAFF_NOT_FOUND")) return "That staff assignment no longer exists.";
  return "The staff change could not be saved.";
}

export default function StaffRoleManager({
  initialStaff,
  initialHistory,
}: {
  initialStaff: StaffAssignment[];
  initialHistory: StaffAuditEntry[];
}) {
  const [staff, setStaff] = useState(initialStaff);
  const [history, setHistory] = useState(initialHistory);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<(typeof roles)[number]>("moderator");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);

  async function refresh() {
    if (!supabase) return;
    const [staffResult, historyResult] = await Promise.all([
      supabase.rpc("joyheart_list_staff_roles"),
      supabase.rpc("joyheart_list_staff_role_audit"),
    ]);
    if (staffResult.error || historyResult.error) {
      throw new Error(staffResult.error?.message || historyResult.error?.message || "");
    }
    setStaff((staffResult.data ?? []) as StaffAssignment[]);
    setHistory((historyResult.data ?? []) as StaffAuditEntry[]);
  }

  async function manage(action: string, nextRole: string | null, target: string | null, targetEmail: string | null) {
    if (!supabase || busy) return;
    setBusy(true);
    setNotice("");
    setFailed(false);
    try {
      const { error } = await supabase.rpc("joyheart_manage_staff", {
        p_action: action,
        p_role: nextRole,
        p_target: target,
        p_email: targetEmail,
      });
      if (error) throw error;
      await refresh();
      setNotice("The staff role was updated.");
      if (action === "appoint") setEmail("");
    } catch (error) {
      setFailed(true);
      setNotice(staffError(error instanceof Error ? error.message : ""));
    } finally {
      setBusy(false);
    }
  }

  function appoint(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void manage("appoint", role, null, email.trim());
  }

  return (
    <main className="staff-review-page">
      <section className="staff-review-shell">
        <p className="staff-review-eyebrow">JoyHeart staff</p>
        <h1>Staff roles</h1>
        <p className="staff-review-intro">Only a Super Admin can appoint staff or change these roles. The database checks the signed-in account again and keeps the last active Super Admin in place.</p>

        <form className="staff-admin-form" onSubmit={appoint}>
          <label htmlFor="staff-email">Account email</label>
          <input id="staff-email" type="email" autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} required maxLength={254} />
          <label htmlFor="staff-role">Role</label>
          <select id="staff-role" value={role} onChange={(event) => setRole(event.target.value as (typeof roles)[number])}>
            <option value="moderator">Moderator</option>
            <option value="admin">Admin</option>
            <option value="super_admin">Super Admin</option>
          </select>
          <button className="button button-primary" type="submit" disabled={busy}>{busy ? "Saving…" : "Appoint staff"}</button>
        </form>
        {notice && <p className={failed ? "staff-review-notice error" : "staff-review-notice"} role={failed ? "alert" : "status"}>{notice}</p>}

        <h2>Current assignments</h2>
        <div className="staff-admin-table-wrap">
          <table className="staff-admin-table">
            <thead>
              <tr><th>Email</th><th>Role</th><th>Status</th><th>Appointed</th><th>Manage</th></tr>
            </thead>
            <tbody>
              {staff.map((assignment) => (
                <tr key={assignment.user_id}>
                  <td data-label="Email">{assignment.email}</td>
                  <td data-label="Role">{assignment.role.replaceAll("_", " ")}</td>
                  <td data-label="Status">{assignment.is_active ? "Active" : "Inactive"}</td>
                  <td data-label="Appointed">{new Date(assignment.appointed_at).toLocaleDateString()}</td>
                  <td data-label="Manage">
                    <div className="staff-admin-actions">
                      {roles.filter((item) => item !== assignment.role).map((item) => (
                        <button key={item} type="button" disabled={busy} onClick={() => void manage("change", item, assignment.user_id, null)}>
                          Make {item.replaceAll("_", " ")}
                        </button>
                      ))}
                      <button type="button" disabled={busy} onClick={() => void manage(assignment.is_active ? "deactivate" : "reactivate", null, assignment.user_id, null)}>
                        {assignment.is_active ? "Deactivate" : "Reactivate"}
                      </button>
                      <button type="button" disabled={busy} onClick={() => void manage("remove", null, assignment.user_id, null)}>Remove</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h2>Role change history</h2>
        <div className="staff-admin-table-wrap">
          <table className="staff-admin-table">
            <thead>
              <tr><th>When</th><th>Action</th><th>Target</th><th>By</th><th>Change</th></tr>
            </thead>
            <tbody>
              {history.length === 0 ? <tr><td colSpan={5}>No staff changes have been recorded.</td></tr> : history.map((entry) => (
                <tr key={entry.id}>
                  <td data-label="When">{new Date(entry.created_at).toLocaleString()}</td>
                  <td data-label="Action">{entry.action}</td>
                  <td data-label="Target">{entry.target_email || "Removed account"}</td>
                  <td data-label="By">{entry.actor_email || "System"}</td>
                  <td data-label="Change">{[entry.previous_role, entry.new_role].filter(Boolean).join(" → ") || entry.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
