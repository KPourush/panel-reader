import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { zipSync } from 'fflate';

const fx = (n: string) => new Uint8Array(readFileSync(join(import.meta.dirname, '..', '..', 'fixtures', 'pages', `${n}.png`)));

/** A CBZ made from the synthetic fixtures; names test natural sort (p2 before p10). */
function makeCbz(): Buffer {
  return Buffer.from(zipSync({
    'Synthetic/p10.png': fx('rows-mixed'), // 6 panels, page 3
    'Synthetic/p1.png': fx('grid-2x3'),    // 6 panels, page 1
    'Synthetic/p2.png': fx('bubbles'),     // 4 panels, page 2
    '__MACOSX/._p1.png': new Uint8Array([0]),
    'ComicInfo.xml': new TextEncoder().encode('<ComicInfo/>'),
  }, { level: 0 }));
}

const reader = (page: Page) => page.getByTestId('reader');

async function tapSide(page: Page, side: 'left' | 'right') {
  const vp = page.viewportSize()!;
  await page.mouse.click(side === 'right' ? vp.width * 0.9 : vp.width * 0.1, vp.height / 2);
  await page.waitForTimeout(350); // single-tap waits out the double-tap window
}

async function expectAt(page: Page, p: number, panel: number) {
  await expect(reader(page)).toHaveAttribute('data-page', String(p));
  await expect(reader(page)).toHaveAttribute('data-panel', String(panel));
}

test('import, read panel by panel, edit, and resume after reload', async ({ page }) => {
  await page.goto('./');
  await page.getByTestId('import').setInputFiles({ name: 'Synthetic_Test.cbz', mimeType: 'application/zip', buffer: makeCbz() });
  const card = page.getByTestId('comic');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Synthetic Test');
  await expect(card).toContainText('3 pages');
  await card.getByRole('button', { name: /Open/ }).click();

  await expectAt(page, 0, 0);
  await expect(reader(page)).toHaveAttribute('data-panels', '6');
  for (let i = 1; i < 6; i++) { await tapSide(page, 'right'); await expectAt(page, 0, i); }
  await tapSide(page, 'right');
  await expectAt(page, 1, 0);                       // last panel -> first panel of next page
  await expect(reader(page)).toHaveAttribute('data-panels', '4');
  await tapSide(page, 'left');
  await expectAt(page, 0, 5);                       // back -> last panel of previous page
  await tapSide(page, 'right');
  await expectAt(page, 1, 0);

  // double tap toggles full page
  const vp = page.viewportSize()!;
  await page.mouse.dblclick(vp.width / 2, vp.height / 2);
  await expect(reader(page)).toHaveAttribute('data-mode', 'page');
  await page.mouse.dblclick(vp.width / 2, vp.height / 2);
  await expect(reader(page)).toHaveAttribute('data-mode', 'panel');

  // long press -> edit mode
  await page.mouse.move(vp.width / 2, vp.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(800);
  await page.mouse.up();
  const editor = page.getByTestId('editor');
  await expect(editor).toBeVisible();
  const before = JSON.parse((await editor.getAttribute('data-quads'))!);
  expect(before).toHaveLength(4);

  // drag the first corner of panel 1
  const h = (await page.getByTestId('handle-0-0').boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + h.width / 2 + 25, h.y + h.height / 2 + 20, { steps: 5 });
  await page.mouse.up();
  const dragged = JSON.parse((await editor.getAttribute('data-quads'))!);
  expect(dragged[0][0][0]).toBeGreaterThan(before[0][0][0] + 0.02);

  // select panel 4 and delete it
  await page.getByTestId('quad-3').locator('circle.num').click();
  await page.getByRole('button', { name: /Delete/ }).click();
  const edited = JSON.parse((await editor.getAttribute('data-quads'))!);
  expect(edited).toHaveLength(3);
  await page.getByRole('button', { name: /Save/ }).click();

  await expect(reader(page)).toHaveAttribute('data-panels', '3');
  await expect(reader(page)).toHaveAttribute('data-source', 'override');
  await tapSide(page, 'right');
  await expectAt(page, 1, 1);
  await page.waitForTimeout(600); // progress is saved with a short debounce

  await page.reload();
  await expectAt(page, 1, 1);
  await expect(reader(page)).toHaveAttribute('data-panels', '3');
  await expect(reader(page)).toHaveAttribute('data-source', 'override');
  await page.mouse.move(vp.width / 2, vp.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(800);
  await page.mouse.up();
  const persisted = JSON.parse((await page.getByTestId('editor').getAttribute('data-quads'))!);
  expect(persisted).toEqual(edited);

  // reset page clears the fix and goes back to detection
  await page.getByRole('button', { name: /Reset page/ }).click();
  await expect(reader(page)).toHaveAttribute('data-panels', '4');
  await expect(reader(page)).toHaveAttribute('data-source', 'detected');

  // library shows progress; delete works
  await page.goto('./#/');
  await expect(page.getByTestId('comic')).toContainText('p. 2/3');
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: /Delete Synthetic Test/ }).click();
  await expect(page.getByTestId('comic')).toHaveCount(0);
});

test('manga mode reverses tap sides and panel order', async ({ page }) => {
  await page.goto('./');
  await page.getByTestId('import').setInputFiles({ name: 'Manga.cbz', mimeType: 'application/zip', buffer: Buffer.from(zipSync({ '1.png': fx('grid-2x3'), '2.png': fx('manga-stack') })) });
  await page.getByRole('button', { name: /Open Manga/ }).click();
  await expectAt(page, 0, 0);
  // open chrome, switch to manga
  const vp = page.viewportSize()!;
  await page.mouse.click(vp.width / 2, vp.height / 2);
  await page.getByRole('button', { name: '◀ Manga' }).click();
  await page.mouse.click(vp.width / 2, vp.height / 2); // hide chrome
  await page.waitForTimeout(350);
  await tapSide(page, 'left'); // left = next in manga mode
  await expectAt(page, 0, 1);
  await tapSide(page, 'right');
  await expectAt(page, 0, 0);
});

test('small lettering is enlarged below the panel, and can be switched off', async ({ page }, info) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto('./');
  await page.getByTestId('import').setInputFiles({ name: 'Letters.cbz', mimeType: 'application/zip', buffer: Buffer.from(zipSync({ '1.png': fx('lettering') })) });
  await page.getByRole('button', { name: /Open Letters/ }).click();
  await expectAt(page, 0, 0);
  await expect(reader(page)).toHaveAttribute('data-enlarged', '3');
  // The three balloons are on the screen, one above or beside the other, below the panel.
  const crops = await Promise.all((await page.locator('.crop').all()).map(async (c) => (await c.boundingBox())!));
  expect(crops).toHaveLength(3);
  for (const c of crops) { expect(c.x).toBeGreaterThanOrEqual(0); expect(c.x + c.width).toBeLessThanOrEqual(412); expect(c.y + c.height).toBeLessThanOrEqual(915); }
  await page.waitForTimeout(700);
  await page.screenshot({ path: info.outputPath('textbox.png') });
  await tapSide(page, 'right');
  await expectAt(page, 0, 1);

  await tapSide(page, 'left');
  await page.mouse.click(206, 450);
  await page.getByRole('button', { name: 'Enlarge text: normal' }).click();
  await expect(reader(page)).toHaveAttribute('data-enlarged', '3');
  await page.getByRole('button', { name: 'Enlarge text: large' }).click();
  await expect(reader(page)).toHaveAttribute('data-enlarged', '0');
  // The choice is saved in the background: reload once it is there.
  await expect.poll(() => page.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('panel-reader');
    open.onsuccess = () => {
      const get = open.result.transaction('settings').objectStore('settings').get('textSize');
      get.onsuccess = () => { open.result.close(); resolve(get.result); };
    };
  }))).toBe('off');
  await page.reload();
  await expect(reader(page)).toHaveAttribute('data-enlarged', '0'); // remembered
});

test('works offline after the first visit', async ({ page, context }) => {
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.reload(); // now controlled by the service worker
  // the server disappears: every request that reaches the network fails
  await context.route('**/*', (r) => r.abort('internetdisconnected'));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Panel Reader' })).toBeVisible();
  const wasm = await page.evaluate(() => fetch('libarchive/libarchive.wasm').then((r) => r.ok));
  expect(wasm).toBe(true);
});

/** Minimal ustar writer: lets the test exercise the libarchive (WASM) import path used for CBR. */
function tar(files: Record<string, Uint8Array>): Buffer {
  const blocks: Buffer[] = [];
  for (const [name, data] of Object.entries(files)) {
    const h = Buffer.alloc(512);
    h.write(name, 0, 100, 'utf8');
    h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(data.length.toString(8).padStart(11, '0') + '\0', 124);
    h.write('00000000000\0', 136);
    h.write('        ', 148);
    h.write('0', 156);
    h.write('ustar\0', 257); h.write('00', 263);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    blocks.push(h, Buffer.from(data), Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}

test('imports through libarchive (the CBR path)', async ({ page }) => {
  await page.goto('./');
  await page.getByTestId('import').setInputFiles({ name: 'Tarred.cbr', mimeType: 'application/octet-stream', buffer: tar({ 'b/02.png': fx('bubbles'), 'b/01.png': fx('splash') }) });
  await expect(page.getByTestId('comic')).toContainText('2 pages');
  await page.getByRole('button', { name: /Open Tarred/ }).click();
  await expect(reader(page)).toHaveAttribute('data-panels', '1'); // splash page first: natural order
  await tapSide(page, 'right');
  await expect(reader(page)).toHaveAttribute('data-panels', '4');
});

test('rejects a file that is not an archive, with a plain message', async ({ page }) => {
  await page.goto('./');
  await page.getByTestId('import').setInputFiles({ name: 'broken.cbr', mimeType: 'application/octet-stream', buffer: Buffer.from('this is not a comic') });
  await expect(page.locator('.notice.error')).toContainText('broken.cbr');
  await expect(page.getByTestId('comic')).toHaveCount(0);
});

function mihonFolder(): Record<string, Uint8Array> {
  return {
    '.nomedia': new Uint8Array(0),
    'Test Series/details.json': new TextEncoder().encode(JSON.stringify({ title: 'Test Series Deluxe', author: 'A. Writer', artist: 'Various', description: 'Synthetic pages only.', genre: ['Test'], status: '2' })),
    'Test Series/cover.png': fx('splash'),
    'Test Series/Vol. 01.cbz': zipSync({ '001.png': fx('grid-2x3'), '002.png': fx('bubbles') }, { level: 0 }),
    'Test Series/Vol. 02.cbz': zipSync({ '001.png': fx('rows-mixed') }, { level: 6 }), // deflated entries
    'Other Series/Vol. 1.cbz': zipSync({ 'x.png': fx('splash') }, { level: 0 }),
  };
}

/**
 * Stand-in for Chrome's folder picker: an OPFS folder filled with the test files. Permission can be
 * flipped to "prompt" with localStorage.perm, like Android Chrome forgetting it between sessions.
 */
async function mockPicker(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle('Comics', { create: true });
    const proto = FileSystemHandle.prototype as unknown as Record<string, unknown>;
    proto.queryPermission = async () => localStorage.getItem('perm') ?? 'granted';
    proto.requestPermission = async () => { localStorage.setItem('perm', 'granted'); return 'granted'; };
  });
  await page.goto('./');
  const files = Object.entries(mihonFolder()).map(([path, data]) => ({ path, b64: Buffer.from(data).toString('base64') }));
  await page.evaluate(async (files) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('Comics', { create: true });
    for (const f of files) {
      const parts = f.path.split('/');
      let dir = root;
      for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
      const w = await (await dir.getFileHandle(parts[parts.length - 1], { create: true })).createWritable();
      await w.write(Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0)));
      await w.close();
    }
  }, files);
}

test('links a Mihon local-source folder in place and rolls into the next volume', async ({ page }) => {
  await mockPicker(page);
  await page.getByRole('button', { name: 'Link folder' }).click();
  await expect(page.getByTestId('import-result')).toContainText('Added 3');
  await expect(page.getByTestId('folder')).toContainText('nothing copied');
  await expect(page.getByTestId('series')).toHaveCount(2);
  // nothing was copied into app storage
  const copied = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    let n = 0;
    try { for await (const _ of (await root.getDirectoryHandle('comics')).values()) n++; } catch { /* no comics dir */ }
    return n;
  });
  expect(copied).toBe(0);

  await page.getByRole('button', { name: 'Open Test Series Deluxe' }).click();
  await expect(page.getByTestId('volume')).toHaveCount(2);
  await expect(page.locator('.series-meta')).toContainText('A. Writer');
  await expect(page.locator('.series-meta')).toContainText('Completed');
  await page.getByRole('button', { name: 'Start Vol. 01' }).click();

  await expectAt(page, 0, 0);
  for (const [pg, pn] of [[0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [1, 0], [1, 1], [1, 2], [1, 3]]) {
    await page.keyboard.press('ArrowRight'); // 6 + 4 panels
    await expectAt(page, pg, pn);
  }
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.toast')).toContainText('tap again for Vol. 02');
  const vol1 = page.url();
  await page.keyboard.press('ArrowRight');
  await expect(page).not.toHaveURL(vol1);
  await expect(reader(page)).toHaveAttribute('data-panels', '6'); // Vol. 02 = rows-mixed, deflated
  await expectAt(page, 0, 0);

  const vp = page.viewportSize()!;
  await page.mouse.click(vp.width / 2, vp.height / 2);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByTestId('volume').first()).toContainText('page 2 of 2');
  await expect(page.getByRole('button', { name: 'Continue Vol. 02' })).toBeVisible();

  // Rescan finds nothing new
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Rescan' }).click();
  await expect(page.getByTestId('import-result')).toContainText('3 already in the library');

  // next session: Android Chrome has forgotten the permission
  await page.evaluate(() => localStorage.setItem('perm', 'prompt'));
  await page.reload();
  await page.getByRole('button', { name: 'Reconnect folder' }).click();
  await expect(page.getByRole('button', { name: 'Rescan' })).toBeVisible();
  await page.getByRole('button', { name: 'Open Test Series Deluxe' }).click();
  await page.getByRole('button', { name: 'Continue Vol. 02' }).click();
  await expect(reader(page)).toHaveAttribute('data-panels', '6');
});

test('without a folder picker, + Folder copies a Mihon folder into app storage', async ({ page }) => {
  await page.addInitScript(() => { delete (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker; });
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { dirname } = await import('node:path');
  const root = join(mkdtempSync(join(tmpdir(), 'mihon-')), 'Comics');
  for (const [p, data] of Object.entries(mihonFolder())) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), data);
  }
  await page.goto('./');
  await page.getByTestId('import-folder').setInputFiles(root);
  await expect(page.getByTestId('import-result')).toContainText('Added 3');
  await expect(page.getByTestId('series')).toHaveCount(2);
  await page.getByRole('button', { name: 'Open Test Series Deluxe' }).click();
  await page.getByRole('button', { name: 'Start Vol. 01' }).click();
  await expect(reader(page)).toHaveAttribute('data-panels', '6');
});
