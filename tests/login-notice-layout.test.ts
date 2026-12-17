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
<main class="auth-page auth-page-login">
  <section class="auth-card" aria-labelledby="login-title">
    <div class="auth-brand-lockup"><img alt="" width="60" height="60" src="/joyheart-mark.svg"><span>JoyHeart</span></div>
    <p class="auth-eyebrow">Welcome back</p>
    <h1 id="login-title">Good to see you again.</h1>
    <p class="auth-intro">Sign in to continue your JoyHeart journey and the connections that matter.</p>
    <form class="auth-form">
      <label for="login-email">Email address</label>
      <input id="login-email" type="email" placeholder="you@example.com">
      <label for="login-password">Password</label>
      <input id="login-password" type="password" placeholder="Enter your password">
      <div class="auth-form-meta"><span class="auth-muted">Secure member access</span><button type="button">Forgot password?</button></div>
      <button class="button button-primary auth-submit" type="submit">Log in</button>
    </form>
    <p class="auth-switch">New to JoyHeart? <a href="/signup">Create an account</a></p>
    <p class="auth-footnote">Never share your password or verification codes with another person.</p>
  </section>
</main>
<div class="joyheart-notices">
  <aside class="pwa-install-banner" aria-label="Install JoyHeart">
    <img alt="" width="42" height="42" src="/pwa-192.svg">
    <div class="pwa-install-copy"><strong>Install the JoyHeart app</strong><span>Get quick access from your home screen.</span></div>
    <button class="pwa-install-button" type="button">Install</button>
  </aside>
  <aside class="jh-consent" aria-label="Cookie preferences">
    <div class="jh-consent-copy">
      <span class="jh-consent-eyebrow">Your privacy, your choice</span>
      <h2>Cookies and your experience</h2>
      <p>JoyHeart uses essential browser storage to keep the site and your choices working. Optional analytics and marketing storage are off unless you choose them. You can change your choice at any time.</p>
      <a href="/cookies">Read our cookie policy</a>
    </div>
    <div class="jh-consent-actions">
      <button class="jh-consent-secondary" type="button">Reject optional</button>
      <button class="jh-consent-secondary" type="button">Manage choices</button>
      <button class="jh-consent-primary" type="button">Accept all</button>
    </div>
  </aside>
</div>`;

function overlaps(a: { left: number; right: number; top: number; bottom: number }, b: { left: number; right: number; top: number; bottom: number }) {
  return a.right > b.left + 1 && a.left < b.right - 1 && a.bottom > b.top + 1 && a.top < b.bottom - 1;
}

test("login stays usable when cookie and install notices are both open", async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || undefined,
  });
  try {
    const page = await browser.newPage();
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(viewport);
      await page.setContent(html);
      const result = await page.evaluate(({ width, height }) => {
        const box = (selector: string) => {
          const element = document.querySelector(selector);
          if (!element) return null;
          const rect = element.getBoundingClientRect();
          return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
        };
        const login = document.querySelector(".auth-submit") as HTMLElement;
        const rect = login.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return {
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          login: box(".auth-submit"),
          install: box(".pwa-install-banner"),
          consent: box(".jh-consent"),
          reject: box(".jh-consent-actions button"),
          accept: box(".jh-consent-primary"),
          loginHit: hit === login || login.contains(hit),
          width,
          height,
        };
      }, viewport);
      assert.ok(result.login && result.install && result.consent && result.reject && result.accept);
      for (const [name, box] of [["login", result.login], ["install", result.install], ["consent", result.consent], ["reject", result.reject], ["accept", result.accept]]) {
        assert.ok(box.left >= -1 && box.right <= viewport.width + 1, `${viewport.width}px ${name} leaves the screen`);
        assert.ok(box.top >= -1 && box.bottom <= viewport.height + 1, `${viewport.width}px ${name} is outside the first screen`);
      }
      assert.equal(result.loginHit, true, `${viewport.width}px login button is covered`);
      assert.ok(!overlaps(result.login, result.install), `${viewport.width}px install banner covers login`);
      assert.ok(!overlaps(result.login, result.consent), `${viewport.width}px cookie banner covers login`);
      assert.ok(!overlaps(result.install, result.consent), `${viewport.width}px notices cover each other`);
      assert.ok(result.reject.bottom <= viewport.height && result.accept.bottom <= viewport.height, `${viewport.width}px consent actions are off screen`);
    }
  } finally {
    await browser.close();
  }
});
