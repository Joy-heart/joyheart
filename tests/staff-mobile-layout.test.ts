import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { chromium } from "playwright-core";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const consentCss = readFileSync(new URL("../app/components/public/resources.css", import.meta.url), "utf8");

const html = `<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  ${css}
  ${consentCss}
  body { margin: 0; }
</style>
<main class="staff-review-page">
  <section class="staff-review-shell">
    <p class="staff-review-eyebrow">JoyHeart staff</p>
    <h1>Staff roles</h1>
    <p class="staff-review-intro">Only a Super Admin can appoint staff or change these roles.</p>
    <form class="staff-admin-form">
      <label for="staff-email">Account email</label>
      <input id="staff-email" type="email" value="jonathankenyanya4@gmail.com">
      <label for="staff-role">Role</label>
      <select id="staff-role"><option>Super Admin</option></select>
      <button class="button button-primary" type="button">Appoint staff</button>
    </form>
    <h2>Current assignments</h2>
    <div class="staff-admin-table-wrap">
      <table class="staff-admin-table">
        <thead><tr><th>Email</th><th>Role</th><th>Status</th><th>Appointed</th><th>Manage</th></tr></thead>
        <tbody>
          <tr>
            <td data-label="Email">jonathankenyanya4@gmail.com</td>
            <td data-label="Role">super admin</td>
            <td data-label="Status">Active</td>
            <td data-label="Appointed">12/17/2026</td>
            <td data-label="Manage">
              <div class="staff-admin-actions">
                <button type="button">Make moderator</button>
                <button type="button">Make admin</button>
                <button type="button">Deactivate</button>
                <button type="button">Remove</button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</main>
<button class="jh-cookie-settings-link" type="button">Cookie settings</button>`;

function overlaps(a, b) {
  return a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
}

test("staff roles stay readable at phone widths and remain a table on desktop", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(html);
    for (const width of [320, 360, 390, 430, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      const result = await page.evaluate(() => {
        const email = document.querySelector('[data-label="Email"]');
        const role = document.querySelector('[data-label="Role"]');
        const status = document.querySelector('[data-label="Status"]');
        const actions = document.querySelector(".staff-admin-actions");
        const heading = document.querySelector("h1");
        const cookie = document.querySelector(".jh-cookie-settings-link");
        const thead = document.querySelector(".staff-admin-table thead");
        const buttons = [...document.querySelectorAll(".staff-admin-actions button")].map((button) => button.getBoundingClientRect());
        const box = (element) => {
          const rect = element.getBoundingClientRect();
          return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
        };
        return {
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          email: box(email),
          role: box(role),
          status: box(status),
          actions: box(actions),
          heading: box(heading),
          cookie: box(cookie),
          buttons,
          tableHeader: getComputedStyle(thead).display,
          emailText: email.textContent,
        };
      });
      assert.ok(result.overflow <= 1, `${width}px page overflow ${result.overflow}`);
      assert.equal(result.emailText, "jonathankenyanya4@gmail.com");
      for (const name of ["email", "role", "status", "actions"]) {
        assert.ok(result[name].width > 0 && result[name].height > 0, `${width}px ${name} is not visible`);
        assert.ok(result[name].left >= -1 && result[name].right <= width + 1, `${width}px ${name} is clipped`);
      }
      for (const button of result.buttons) {
        assert.ok(button.right <= width + 1 && button.left >= -1, `${width}px action is outside the viewport`);
        assert.ok(!overlaps(button, result.email), `${width}px action overlaps the email`);
      }
      assert.ok(!overlaps(result.cookie, result.heading), `${width}px cookie settings covers the heading`);
      assert.ok(!overlaps(result.cookie, result.actions), `${width}px cookie settings covers the actions`);
      if (width <= 430) assert.equal(result.tableHeader, "none", `${width}px still shows the wide table header`);
      if (width === 1280) assert.notEqual(result.tableHeader, "none", "desktop lost the table header");
    }
  } finally {
    await browser.close();
  }
});
