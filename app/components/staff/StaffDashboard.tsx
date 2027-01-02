import StaffSignOut from "@/app/components/staff/StaffSignOut";
import StaffTheme from "@/app/components/staff/StaffTheme";
import { roleLabel, type LeadershipRole } from "@/app/lib/staff/staff-access";
import type { StaffActivityView, StaffConsoleLink, StaffMetric } from "@/app/lib/staff/staff-dashboard";

const TOOL_COPY: Record<string, string> = {
  "/staff/photos": "Open the private queue and approve or reject photos that are waiting.",
  "/staff/profiles": "Publish a complete profile that is waiting for review. Moderators cannot publish.",
  "/staff/reports": "Review member reports. Deleted-message evidence is limited to a Super Admin.",
  "/staff/openings": "Read or curate Guided Opening Acts prompts. Only a Super Admin can activate one.",
  "/staff/billing": "View plan availability and aggregate subscription counts. Read-only; no payment or membership changes.",
  "/staff/roles": "Appoint staff, change a role, or remove access. Super Admin only.",
};

export default function StaffDashboard({
  email,
  role,
  navigation,
  metrics,
  tools,
  activity,
}: {
  email: string;
  role: LeadershipRole;
  navigation: StaffConsoleLink[];
  metrics: StaffMetric[];
  tools: { href: string; label: string }[];
  activity: StaffActivityView;
}) {
  return (
    <div className="staff-console">
      <StaffTheme />
      <header className="staff-console-header">
        <a className="staff-console-brand" href="/staff/dashboard">
          <img src="/joyheart-mark.svg" alt="" width="36" height="36" />
          <span>JoyHeart</span>
        </a>
        <p className="staff-console-kicker">Staff dashboard</p>
        <div className="staff-console-account">
          <p>{roleLabel(role)}</p>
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
            <p>Welcome</p>
            <h1>Staff control center</h1>
            <p>You are signed in as <strong>{roleLabel(role)}</strong>.</p>
            {email ? <p className="staff-console-email">{email}</p> : <p className="staff-console-email">Signed-in staff account</p>}
          </section>
          <section className="staff-console-metrics" aria-label="Operational summary">
            {metrics.map((metric) => {
              const body = (
                <>
                  <span>{metric.title}</span>
                  <strong>{metric.value}</strong>
                  <small>{metric.detail}</small>
                </>
              );
              return metric.href ? (
                <a className="staff-console-card" href={metric.href} key={metric.id}>{body}</a>
              ) : (
                <article className="staff-console-card" key={metric.id}>{body}</article>
              );
            })}
          </section>
          {activity.state === "hidden" ? null : (
            <section className="staff-console-panel" aria-label="Recent staff actions">
              <h2>Recent staff actions</h2>
              {activity.state === "unavailable" ? <p>Recent staff changes could not be loaded.</p> : null}
              {activity.state === "empty" ? <p>No staff role changes have been recorded.</p> : null}
              {activity.state === "ready" ? (
                <ol>
                  {activity.items.map((item) => (
                    <li key={item.id}>
                      <span>{item.text}</span>
                      <time>{item.when}</time>
                    </li>
                  ))}
                </ol>
              ) : null}
            </section>
          )}
          <section className="staff-console-panel" aria-label="Staff tools">
            <h2>Staff tools</h2>
            <ul>
              {tools.map((tool) => (
                <li key={tool.href}>
                  <a href={tool.href}>
                    <strong>{tool.label}</strong>
                    <span>{TOOL_COPY[tool.href] ?? "Open this staff tool."}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        </main>
      </div>
    </div>
  );
}
