import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright-core";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const consentCss = readFileSync(new URL("../app/components/public/resources.css", import.meta.url), "utf8");

const html = `<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>${css}${consentCss} body { margin: 0; }</style>
<header class="site-header"><a class="brand" href="/">JoyHeart</a></header>
<main class="profile-setup-page">
  <section class="profile-setup-shell">
    <div class="profile-setup-heading"><p class="profile-setup-eyebrow">Your JoyHeart profile</p><h1>Let people meet the real you.</h1></div>
    <form id="profile-details" class="profile-setup-form">
      <label for="profile-display-name">Display name</label>
      <input id="profile-display-name" value="Amina">
      <div class="profile-form-grid">
        <div><label for="profile-country">Country</label><select id="profile-country"><option>Kenya</option></select></div>
        <div><label for="profile-region">Region, state or county</label><select id="profile-region"><option>Kisii</option></select></div>
        <div><label for="profile-city">City or town</label><input id="profile-city" value="Kisii"></div>
      </div>
      <p class="profile-field-hint">Only this broad location is used. Your exact address and GPS are never requested.</p>
      <div id="profile-photos"><p>Photo awaiting review. Not shown publicly.</p></div>
      <p class="profile-form-notice success" role="status">Saved privately to your account. Submit your profile for review.</p>
      <button class="button button-primary profile-save-button" type="submit">Save profile details</button>
      <section id="profile-review"><strong>Submit your profile for review</strong><p>Saving details does not publish your profile.</p><button type="button">Submit profile for review</button></section>
    </form>
  </section>
</main>
<section id="profile-compatibility" class="profile-compatibility">
  <h2>Help us understand what feels right to you.</h2>
  ${["communication", "weekend", "conflict", "values", "affection", "pace"].map((key, index) => `<fieldset class="profile-personality-question"><legend>${index + 1}. ${key}</legend><label class="profile-choice"><input type="radio" name="${key}" checked><span>Sample answer</span></label></fieldset>`).join("")}
  <button class="button button-primary profile-save-button" id="save-compatibility" type="button">Save compatibility settings</button>
  <p class="profile-form-notice success">Saved privately to your account.</p>
</section>
<div class="joyheart-notices">
  <aside class="pwa-install-banner"><strong>Install the JoyHeart app</strong><button class="pwa-install-button" type="button">Install</button></aside>
  <aside class="jh-consent"><h2>Cookies and your experience</h2><div class="jh-consent-actions"><button class="jh-consent-secondary" type="button">Reject optional</button><button class="jh-consent-primary" type="button">Accept all</button></div></aside>
</div>`;

test("profile screens fit the phone and desktop without a notice covering the save button", async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
  try {
    const page = await browser.newPage();
    let geoRequests = 0;
    page.on("permission", () => { geoRequests += 1; });
    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
      await page.setViewportSize(viewport);
      await page.setContent(html);
      await page.locator(".profile-setup-form .profile-save-button").evaluate((element) => {
        element.scrollIntoView({ block: "center" });
      });
      const result = await page.evaluate((width) => {
        const button = document.querySelector(".profile-setup-form .profile-save-button");
        if (!button) return null;
        const rect = button.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, Math.min(rect.top + rect.height / 2, window.innerHeight - 1));
        const box = (selector: string) => {
          const element = document.querySelector(selector);
          if (!element) return null;
          const next = element.getBoundingClientRect();
          return { left: next.left, right: next.right, width: next.width };
        };
        return {
          questions: document.querySelectorAll(".profile-personality-question").length,
          region: box("#profile-region"),
          city: box("#profile-city"),
          save: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
          saveHit: hit === button || button.contains(hit),
          hint: document.body.innerText.includes("GPS are never requested"),
          review: Boolean(document.querySelector("#profile-review")),
          overflow: document.documentElement.scrollWidth - width,
        };
      }, viewport.width);
      assert.ok(result);
      assert.equal(result.questions, 6);
      assert.equal(result.review, true);
      assert.equal(result.hint, true);
      assert.equal(result.saveHit, true, `${viewport.width}px save button is covered`);
      assert.ok(result.region && result.region.left >= -1 && result.region.right <= viewport.width + 1);
      assert.ok(result.city && result.city.left >= -1 && result.city.right <= viewport.width + 1);
      assert.ok(result.save.left >= -1 && result.save.right <= viewport.width + 1);
      assert.ok(result.overflow <= 2, `${viewport.width}px overflow ${result.overflow}`);
    }
    assert.equal(geoRequests, 0);
  } finally {
    await browser.close();
  }
});
