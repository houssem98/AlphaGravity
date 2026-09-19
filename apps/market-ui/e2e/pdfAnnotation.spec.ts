// PA-6 · the PDF annotation feature end to end, in a real Chromium.
//
// What is REAL: signing in through /auth, storing the original in the private
// `documents` bucket, pdf.js painting the page on a canvas, a mouse drag selecting
// text, the highlight saved to document_annotations, a full page reload, and a
// second account trying to open the first account's document.
//
// What is STUBBED, and only this: the two gravity-api calls, POST
// /v1/documents/ingest and GET /v1/documents. Production gravity-api runs the
// 2026-07-07 image — its list route answers 500 — and Fly deploys are blocked on
// an unpaid invoice; a real ingest would also file this probe PDF into the shared
// search corpus. Neither call is part of this feature: ingest's only output the
// feature uses is a document id, and the list only needs to show that id.
//
// Run against a local dev server, because prod does not have this code yet:
//   E2E_BASE_URL=http://localhost:5173 npx playwright test e2e/pdfAnnotation.spec.ts --project=chromium
import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HERE, '../src/components/pdf/__fixtures__/probe.pdf');
const SHOTS = join(HERE, '../test-results/pdf-annotation');

// The probe accounts PA-2 created live only in the git-ignored root .env.
const env: Record<string, string> = (() => {
    const out: Record<string, string> = {};
    try {
        for (const line of readFileSync(join(HERE, '../../../.env'), 'utf8').split('\n')) {
            const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
            if (m && m[2].trim()) out[m[1]] = m[2].trim();
        }
    } catch { /* no .env: the tests skip below rather than fail on a missing secret */ }
    return { ...out, ...(process.env as Record<string, string>) };
})();

const A = { email: env.PA_PROBE_EMAIL_A, password: env.PA_PROBE_PASSWORD_A };
const B = { email: env.PA_PROBE_EMAIL_B, password: env.PA_PROBE_PASSWORD_B };
const DOC = `e2e-pa6-${Date.now()}`;
const TITLE = 'probe.pdf';

test.describe.configure({ mode: 'serial' });
test.skip(!A.email || !B.email, 'probe accounts are not configured in .env');

async function stubGravityApi(page: Page) {
    await page.route('**/v1/documents**', async route => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/v1/documents/ingest') && route.request().method() === 'POST') {
            return route.fulfill({ json: { document_id: DOC, chunk_count: 3, ticker: '', filing_type: 'upload', sections_found: 1 } });
        }
        if (url.pathname.endsWith('/v1/documents') && route.request().method() === 'GET') {
            return route.fulfill({ json: { documents: [{
                id: DOC, ticker: '', company_name: '', filing_type: 'upload', filing_date: null,
                title: TITLE, chunk_count: 3, status: 'indexed', created_at: new Date().toISOString(),
            }] } });
        }
        return route.continue();
    });
}

async function signIn(page: Page, who: { email: string; password: string }) {
    await page.goto('/auth');
    await page.getByPlaceholder('you@example.com').fill(who.email);
    await page.getByPlaceholder('Enter password').fill(who.password);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL('**/search', { timeout: 60_000 });
}

const heading = (page: Page) => page.locator('[data-page="1"] [data-text-layer] span', { hasText: 'ALPHAGRAVITY PROBE PHRASE page 1' });

test('owner uploads, highlights with a real mouse drag, reloads, and the highlight is still there', async ({ page }) => {
    await stubGravityApi(page);
    await signIn(page, A);
    await page.goto('/documents');

    await page.locator('input[type="file"]').setInputFiles(FIXTURE);
    const viewFresh = page.getByRole('button', { name: 'View', exact: true });
    await expect(viewFresh).toBeVisible();
    // The original was kept: no "not kept" warning beside the finished upload.
    await expect(page.getByText('not kept for later viewing')).toHaveCount(0);

    await viewFresh.click();
    await expect(heading(page)).toBeVisible();

    // Select the heading with the mouse, exactly as a user would.
    const box = (await heading(page).boundingBox())!;
    await page.mouse.move(box.x + 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 12 });
    await page.mouse.up();

    await expect(page.locator('[data-highlight-menu]')).toBeVisible();
    await page.locator('[data-highlight-menu] [data-color="yellow"]').click();

    const drawn = page.locator('[data-page="1"] [data-highlight]').first();
    await expect(drawn).toBeVisible();
    const before = (await drawn.boundingBox())!;
    // The highlight sits on the text it was made from.
    expect(Math.abs(before.x - box.x)).toBeLessThan(6);
    expect(Math.abs(before.y + before.height / 2 - (box.y + box.height / 2))).toBeLessThan(6);
    await page.screenshot({ path: join(SHOTS, '1-highlighted.png') });

    // Full reload: nothing held in memory survives this.
    await page.reload();
    await page.getByRole('button', { name: `View ${TITLE}` }).click();
    await expect(heading(page)).toBeVisible();
    const after = page.locator('[data-page="1"] [data-highlight]').first();
    await expect(after).toBeVisible();
    const reloaded = (await after.boundingBox())!;
    for (const k of ['x', 'y', 'width', 'height'] as const) {
        expect(Math.abs(reloaded[k] - before[k]), `${k} moved across reload`).toBeLessThan(1);
    }

    // Add a note, and see it come back after another reload. The overlay ignores
    // pointer events, so this real click lands on the page, which hit-tests it.
    await page.mouse.click(reloaded.x + reloaded.width / 2, reloaded.y + reloaded.height / 2);
    const editor = page.locator('[data-note-editor]');
    await expect(editor).toBeVisible();
    await editor.locator('textarea').fill('PA-6: note survives a reload');
    await editor.getByRole('button', { name: 'Save note' }).click();
    // The editor closes only once the database has confirmed the save, so reloading
    // right after this cannot abort it — the race this test first caught.
    await expect(editor).toHaveCount(0);
    await expect(page.locator('[data-annotation-problem]')).toHaveCount(0);

    await page.reload();
    await page.getByRole('button', { name: `View ${TITLE}` }).click();
    const again = page.locator('[data-page="1"] [data-highlight]').first();
    await expect(again).toBeVisible();
    const b2 = (await again.boundingBox())!;
    await page.mouse.click(b2.x + b2.width / 2, b2.y + b2.height / 2);
    await expect(page.locator('[data-note-editor] textarea')).toHaveValue('PA-6: note survives a reload');
    await page.screenshot({ path: join(SHOTS, '2-after-reload-with-note.png') });
});

test('a second account cannot open the first account\'s document', async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await stubGravityApi(page);
    await signIn(page, B);
    await page.goto('/documents');

    // Same document id in B's list (the stub lists it for everyone): B must get
    // nothing, because the bucket path is under A's user id and RLS denies B.
    await page.getByRole('button', { name: `View ${TITLE}` }).click();
    await expect(page.getByRole('status')).toContainText('No stored copy');
    await expect(page.getByRole('dialog', { name: `Viewing ${TITLE}` })).toHaveCount(0);
    await page.screenshot({ path: join(SHOTS, '3-second-user-denied.png') });
    await context.close();
});

// Leave nothing behind in the shared project: the stored PDF and every highlight
// the first test created.
test.afterAll(async () => {
    if (!A.email) return;
    const auth = await (await fetch(`${env.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { apikey: env.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: A.email, password: A.password }),
    })).json();
    const headers = { Authorization: `Bearer ${auth.access_token}`, apikey: env.SUPABASE_ANON_KEY };
    await fetch(`${env.SUPABASE_URL}/rest/v1/document_annotations?document_id=eq.${DOC}`, { method: 'DELETE', headers });
    await fetch(`${env.SUPABASE_URL}/storage/v1/object/documents`, {
        method: 'DELETE',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: [`${auth.user.id}/${DOC}.pdf`] }),
    });
});
