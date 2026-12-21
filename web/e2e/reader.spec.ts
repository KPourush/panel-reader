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
