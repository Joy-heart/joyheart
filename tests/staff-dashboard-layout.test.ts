import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { chromium } from "playwright-core";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const mark = readFileSync(new URL("../public/joyheart-mark.svg", import.meta.url), "utf8");
const logo = `data:image/svg+xml,${encodeURIComponent(mark)}`;

function overlaps(a, b) {
  return a.right > b.left + 1 && a.left < b.right - 1 && a.bottom > b.top + 1 && a.top < b.bottom - 1;
}

function dashboardHtml(role: "admin" | "super_admin") {
  const staffLink = role === "super_admin" ? `<a href="/staff/roles">Staff roles</a>` : "";
  const staffCard = role === "super_admin"
    ? `<a class="staff-console-card" href="/staff/roles"><span>Staff management</span><strong>0</strong><small>0 active staff assignments. 0 inactive assignments.</small></a>`
    : "";
  const activity = role === "super_admin"
    ? `<section class="staff-console-panel" aria-label="Recent staff actions"><h2>Recent staff actions</h2><ol><li><span>Super Admin appointed joyheartapp@gmail.com as Admin.</span><time>17 Dec 2026, 12:00 UTC</time></li></ol></section>`
    : "";
  return `<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>${css} body { margin: 0; }</style>
<header class="site-header"><a class="brand" href="/">JoyHeart public</a></header>
<div class="staff-console">
  <header class="staff-console-header">
    <a class="staff-console-brand" href="/staff/dashboard"><img src="${logo}" alt="" width="36" height="36"><span>JoyHeart</span></a>
    <p class="staff-console-kicker">Staff dashboard</p>
    <div class="staff-console-account"><p>${role === "super_admin" ? "Super Admin" : "Admin"}</p><button class="staff-console-signout" type="button">Sign out</button></div>
    <details class="staff-console-drawer"><summary>Menu</summary><nav><a href="/staff/dashboard" aria-current="page">Dashboard</a><a href="/staff/photos">Photo review</a><a href="/staff/reports">Member reports</a>${staffLink}</nav></details>
  </header>
  <div class="staff-console-body">
    <aside class="staff-console-sidebar"><p>Navigation</p><nav><a href="/staff/dashboard" aria-current="page">Dashboard</a><a href="/staff/photos">Photo review</a><a href="/staff/reports">Member reports</a>${staffLink}</nav></aside>
    <main class="staff-console-main">
      <section class="staff-console-welcome"><p>Welcome</p><h1>Staff control center</h1><p>You are signed in as <strong>${role === "super_admin" ? "Super Admin" : "Admin"}</strong>.</p><p class="staff-console-email">jonathankenyanya4@gmail.com</p></section>
      <section class="staff-console-metrics">
        <a class="staff-console-card" href="/staff/photos"><span>Pending photo reviews</span><strong>0</strong><small>No photos are waiting for review.</small></a>
        ${staffCard}
        <article class="staff-console-card"><span>System status</span><strong>Checked</strong><small>Photo review queue: available. This only reports data this page could read.</small></article>
      </section>
      ${activity}
      <section class="staff-console-panel"><h2>Staff tools</h2><ul><li><a href="/staff/photos"><strong>Review pending photos</strong><span>Open the private queue and approve or reject photos that are waiting.</span></a></li><li><a href="/staff/reports"><strong>Review member reports</strong><span>Review member reports. Deleted-message evidence is limited to a Super Admin.</span></a></li></ul></section>
    </main>
  </div>
</div>
<button class="jh-cookie-settings-link" type="button">Cookie settings</button>`;
}

test("staff dashboard stays readable in light and dark at phone and desktop widths", async () => {
  const browser = await chromium.launch({ headless: true });
  const shotDir = process.env.SAVE_STAFF_SHOTS;
  if (shotDir) mkdirSync(shotDir, { recursive: true });
  try {
    const page = await browser.newPage();
    for (const role of ["super_admin", "admin"] as const) {
      await page.setContent(dashboardHtml(role));
      if (role === "admin") {
        assert.equal(await page.locator("text=Staff roles").count(), 0);
        assert.equal(await page.locator("text=Recent staff actions").count(), 0);
      } else {
        assert.ok(await page.locator("a[href='/staff/roles']").count() >= 2);
      }
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme === "dark" ? "light" : "dark" });
        await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, scheme);
        for (const width of [320, 360, 390, 430, 1280]) {
          await page.setViewportSize({ width, height: 900 });
          const result = await page.evaluate(() => {
            const email = document.querySelector(".staff-console-email");
            const signOut = document.querySelector(".staff-console-signout");
            const sidebar = document.querySelector(".staff-console-sidebar");
            const drawer = document.querySelector(".staff-console-drawer");
            const card = document.querySelector(".staff-console-card");
            const publicHeader = document.querySelector(".site-header");
            const box = (element) => {
              const rect = element.getBoundingClientRect();
              return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
            };
            return {
              overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              email: box(email),
              signOut: box(signOut),
              sidebar: getComputedStyle(sidebar).display,
              drawer: getComputedStyle(drawer).display,
              publicHeader: getComputedStyle(publicHeader).display,
              card: getComputedStyle(card).backgroundColor,
            };
          });
          assert.ok(result.overflow <= 1, `${role} ${scheme} ${width} overflow ${result.overflow}`);
          assert.equal(result.publicHeader, "none");
          assert.equal(result.email.width > 0, true);
          assert.equal(overlaps(result.email, result.signOut), false, `${role} ${scheme} ${width} email overlaps sign out`);
          if (width >= 1280) {
            assert.notEqual(result.sidebar, "none");
            assert.equal(result.drawer, "none");
          } else {
            assert.equal(result.sidebar, "none");
            assert.notEqual(result.drawer, "none");
          }
          if (role === "super_admin") {
            const activity = page.locator("[aria-label='Recent staff actions'] li span");
            assert.equal(await activity.textContent(), "Super Admin appointed joyheartapp@gmail.com as Admin.");
            const box = await activity.boundingBox();
            assert.ok(box);
            assert.ok(box.x >= 0 && box.x + box.width <= width + 1, `${scheme} ${width} activity overflow`);
          }
          if (scheme === "dark") assert.notEqual(result.card, "rgb(255, 253, 251)");
          if (scheme === "light") assert.equal(result.card, "rgba(255, 253, 251, 0.94)");
          if (shotDir && role === "super_admin" && (width === 390 || width === 1280)) {
            if (width === 390) await page.locator(".staff-console-drawer").evaluate((element) => { element.open = true; });
            await page.screenshot({ path: `${shotDir}/${scheme}-${width}.png`, fullPage: true });
            if (width === 390) await page.locator(".staff-console-drawer").evaluate((element) => { element.open = false; });
          }
          if (shotDir && role === "admin" && scheme === "light" && width === 1280) {
            await page.screenshot({ path: `${shotDir}/admin-light-1280.png`, fullPage: true });
          }
        }
      }
      await page.emulateMedia({ colorScheme: "dark" });
      await page.evaluate(() => { delete document.documentElement.dataset.theme; });
      const untouched = await page.evaluate(() => getComputedStyle(document.querySelector(".staff-console-card")).backgroundColor);
      assert.equal(untouched, "rgba(255, 253, 251, 0.94)", `${role} stays light when the app has not selected a theme`);
    }
  } finally {
    await browser.close();
  }
});
