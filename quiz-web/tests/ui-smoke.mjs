import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const base = process.env.SMOKE_BASE_URL || 'http://127.0.0.1:3100';
const adminUsername = process.env.SMOKE_ADMIN_USERNAME;
const adminPassword = process.env.SMOKE_ADMIN_PASSWORD;
const out = new URL('../.artifacts/screenshots/', import.meta.url);
mkdirSync(out, { recursive: true });
const shot = (name) => fileURLToPath(new URL(name, out));
const executablePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ executablePath, headless: true });

try {
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' });
  const page = await desktop.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto(base + '/', { waitUntil: 'networkidle' });
  console.log('home title:', await page.title());
  console.log('home h1:', (await page.locator('h1').innerText()).replace(/\n/g, ' / '));
  await page.screenshot({ path: shot('home-desktop.png'), fullPage: true });
  console.log('home overflow:', await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth));

  await page.getByRole('link', { name: '主持人登录' }).first().click();
  await page.waitForURL('**/login');
  console.log('login title:', await page.title());
  await page.screenshot({ path: shot('login-desktop.png'), fullPage: true });

  if (adminUsername && adminPassword) {
    await page.getByLabel('账号').fill(adminUsername);
    await page.getByLabel('密码', { exact: true }).fill('wrong-password');
    await page.getByRole('button', { name: '登录控制台' }).click();
    await page.locator('.form-error').waitFor({ timeout: 15000 });
    console.log('wrong login message:', await page.locator('.form-error').innerText());
    console.log('username kept after failure:', await page.getByLabel('账号').inputValue());
    await page.screenshot({ path: shot('login-error.png'), fullPage: true });

    await page.getByLabel('密码', { exact: true }).fill(adminPassword);
    await page.getByRole('button', { name: '登录控制台' }).click();
    await page.waitForURL('**/host', { timeout: 20000 });
    console.log('logged in, path:', new URL(page.url()).pathname);
    console.log('host heading:', await page.locator('h1').innerText());
    console.log('host error (expected before SQL setup):', await page.locator('.setup-error-message').innerText().catch(() => 'none'));
    const cookies = await desktop.cookies();
    const session = cookies.find((c) => c.name === 'quiz_host_session');
    console.log('host cookie:', session ? { httpOnly: session.httpOnly, sameSite: session.sameSite, path: session.path, hasValue: session.value.length > 50 } : 'missing');
    await page.screenshot({ path: shot('host-setup-error.png'), fullPage: true });
  } else {
    console.log('login checks skipped: set SMOKE_ADMIN_USERNAME and SMOKE_ADMIN_PASSWORD to run them');
  }
  console.log('page errors:', errors.length ? errors : 'none');
  await desktop.close();

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const m = await mobile.newPage();
  await m.goto(base + '/', { waitUntil: 'networkidle' });
  console.log('mobile overflow:', await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth));
  await m.screenshot({ path: shot('home-mobile.png'), fullPage: true });
  await m.goto(base + '/login', { waitUntil: 'networkidle' });
  console.log('mobile login overflow:', await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth));
  await m.screenshot({ path: shot('login-mobile.png'), fullPage: true });
  await mobile.close();
} finally {
  await browser.close();
}
