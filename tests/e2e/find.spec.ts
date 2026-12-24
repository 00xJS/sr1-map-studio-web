// Find anything (Ctrl+K) in a real browser: on the site's pages, in the editor and while a map is played, without the
// editor being loaded for it. With E2E_SHOTS=<folder> it also saves screenshots at 1280 and 375 px.
import { expect, test, type Page } from '@playwright/test'

const shots = process.env.E2E_SHOTS
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }) }
const palette = (page: Page) => page.getByRole('dialog', { name: 'Find anything' })
const box = (page: Page) => palette(page).getByRole('combobox')
const opener = (page: Page) => page.getByRole('button', { name: 'Find anything', exact: true })
const first = (page: Page) => palette(page).getByRole('option').first()

/** A small map with a floor to stand on, and one in Recently deleted. */
async function maps(page: Page) {
  await page.goto('/about')
  return page.evaluate(async () => {
    const src = '/src/lib/'
    const { db } = await import(/* @vite-ignore */ src + 'db.ts'), { moveToBin } = await import(/* @vite-ignore */ src + 'myWork.ts')
    const { newProject, newMarker } = await import(/* @vite-ignore */ src + 'project.ts')
    localStorage.setItem('sr1-tour-done', '1')
    const ids: string[] = []
    for (const name of ['Dock yard', 'Dock yard two', 'Dock yard old']) {
      const p = newProject(name)
      p.markers = [newMarker('Shared spawn', [0, 0, 0])]
      await db.putProject({ id: p.id, name, updated_at: p.updated_at, project: p })
      ids.push(p.id)
    }
    await moveToBin('map', ids[2])
    return ids
  })
}

for (const [size, viewport] of [['computer', { width: 1280, height: 860 }], ['phone', { width: 375, height: 812 }]] as const) {
  test(`every page has it, on a ${size}`, async ({ page }) => {
    const errors: string[] = [], loaded: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => loaded.push(new URL(r.url()).pathname))
    await page.setViewportSize(viewport)
    await maps(page)
    loaded.length = 0
    for (const at of ['/settings', '/connect', '/about']) {
      await page.goto(at)
      const button = opener(page)
      await expect(button).toContainText('Ctrl+K')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
      await button.focus()
      await page.keyboard.press('Control+k')
      await expect(box(page)).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(palette(page)).toBeHidden()
      await expect(button).toBeFocused()
    }
    // What the dialog needs is small: no 3D, no editor, no prefabs.
    expect(loaded.filter((p) => /three|EditorPage|CommandPalette|prefab/i.test(p))).toEqual([])
    for (const at of ['/', '/maps', '/city', '/missions', '/proven']) {
      await page.goto(at)
      await opener(page).click()
      await expect(box(page)).toBeFocused()
      await page.keyboard.press('Control+k')
      await expect(palette(page)).toBeHidden()
    }
    await page.goto('/about')
    await shot(page, `find-button-${size}`)
    await opener(page).click()
    await expect(first(page)).toBeVisible()
    await shot(page, `find-open-${size}`)
    await box(page).fill('dock')
    await expect(palette(page).getByRole('option')).toHaveCount(2)
    await shot(page, `find-maps-${size}`)
    await box(page).fill('dark mode')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/settings$/)
    await expect(page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Auto' })).toBeFocused()
    await expect(page.getByRole('group', { name: 'Theme' })).toBeInViewport()
    await shot(page, `find-theme-${size}`)
    await page.keyboard.press('Control+k')
    await box(page).fill('hotkeys')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: 'Keys' })).toBeInViewport()
    await shot(page, `find-keys-${size}`)
    expect(errors).toEqual([])
  })
}

test('from map to map, with the tools only while one is open', async ({ page }) => {
  const [one, two] = await maps(page)
  await page.goto('/editor/' + one)
  await expect(page.locator('.editor-bar')).toBeVisible({ timeout: 60_000 })
  // (A dev server just started reloads the page once, as it first meets the editor's packages.)
  await expect(async () => {
    if (!(await palette(page).isVisible())) await page.keyboard.press('Control+k')
    await expect(box(page)).toBeFocused({ timeout: 2000 })
  }).toPass({ timeout: 60_000 })
  await box(page).fill('fog')
  await expect(palette(page).getByRole('option', { name: /^Time and weather/ })).toBeVisible()
  await shot(page, 'find-editor')
  await box(page).fill('yard two')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(two))
  await expect(page.getByLabel('Map name')).toHaveValue('Dock yard two')
  await page.keyboard.press('Control+k')
  await box(page).fill('my work')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/$/)
  await page.keyboard.press('Control+k')
  await box(page).fill('eyedropper')
  await expect(palette(page).getByRole('status')).toContainText('Nothing found')
  await expect(palette(page).getByRole('option')).toHaveCount(0)
})

test('it stays shut while a map is played, and opens over the menu', async ({ page }) => {
  const [one] = await maps(page)
  await page.goto('/play/' + one)
  const roam = page.getByRole('button', { name: /free roam|roam/i }).first()
  await expect(roam).toBeVisible({ timeout: 60_000 })
  await page.keyboard.press('Control+k')
  await expect(box(page)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(palette(page)).toBeHidden()
  await roam.click()
  await expect(page.locator('.walk-crosshair')).toBeVisible()
  await page.waitForFunction(() => !!document.pointerLockElement)
  await page.keyboard.press('Control+k')
  await page.waitForTimeout(400)
  await expect(palette(page)).toBeHidden()
  expect(await page.evaluate(() => !!document.pointerLockElement)).toBe(true)
})
