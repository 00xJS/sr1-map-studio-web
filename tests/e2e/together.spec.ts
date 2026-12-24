// Several objects at once in a real browser: a box drawn with Shift held, then one change for all of them.
import { expect, test, type Page } from '@playwright/test'

const shots = process.env.E2E_SHOTS
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }) }

test('a box picks several, which are resized, painted and made pass-through together', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => { try { localStorage.setItem('sr1-tour-done', '1') } catch { /* none */ } })
  await page.goto('/')
  await page.getByRole('button', { name: /make your first map/i }).click()
  await page.getByRole('dialog', { name: /start a map|generate/i }).getByRole('button', { name: /create this map/i }).first().click()
  await page.waitForURL(/\/editor\//, { timeout: 90_000 })
  await expect(page.locator('.editor-bar')).toBeVisible({ timeout: 60_000 })
  const tips = page.getByRole('button', { name: /hide these tips/i })
  if (await tips.isVisible().catch(() => false)) await tips.click()
  await page.waitForTimeout(2500)

  const box = (await page.locator('.viewport canvas').first().boundingBox())!
  const x = (f: number) => box.x + box.width * f, y = (f: number) => box.y + box.height * f
  const camera = () => page.evaluate(() => (window as any).__viewer.camera.position.toArray() as number[])
  const before = await camera()
  const panel = page.getByRole('region', { name: 'Selected' })

  await page.keyboard.down('Shift')
  await page.mouse.move(x(0.2), y(0.15))
  await page.mouse.down()
  await page.mouse.move(x(0.5), y(0.5), { steps: 5 })
  await page.mouse.move(x(0.8), y(0.8), { steps: 5 })
  await expect(page.locator('.pick-box')).toBeVisible()
  await shot(page, 'together-box')
  await page.mouse.up()
  await page.keyboard.up('Shift')
  await expect(panel.locator('.inspector-head')).toContainText(/\d+ objects/)
  expect(await camera()).toEqual(before)
  await shot(page, 'together-picked')

  // Half the size, as one piece, and back.
  const sizes = () => page.evaluate(() => { const v = (window as any).__viewer; return v.project.scene_items.map((it: any) => (it.shape ? it.shape.size[0] : it.scale)) as number[] })
  const was = await sizes()
  await panel.getByRole('button', { name: 'Half' }).click()
  await expect.poll(async () => (await sizes()).filter((v, i) => Math.abs(v - was[i] / 2) < 0.001).length).toBeGreaterThan(1)
  await shot(page, 'together-half')
  await page.getByRole('button', { name: /undo/i }).first().click()
  await expect.poll(sizes).toEqual(was)

  // One texture on every surface.
  await panel.getByRole('button', { name: 'Change every surface' }).click()
  await panel.locator('.palette .swatch-btn').filter({ hasText: /brick/i }).first().click()
  await expect(panel.getByText(/^on (\d+) of \1$/)).toBeVisible()
  await shot(page, 'together-painted')

  const solid = panel.getByRole('checkbox', { name: /^Solid/ })
  await solid.setChecked(false)
  await expect(solid).not.toBeChecked()

  // The button in the list does the same for a finger or without Shift.
  await page.getByRole('tab', { name: 'Build' }).click()
  await page.getByRole('button', { name: 'Pick with a box' }).click()
  await expect(page.getByText('Draw a box round the objects to pick')).toBeVisible()
  await page.mouse.move(x(0.45), y(0.12)); await page.mouse.down(); await page.mouse.move(x(0.55), y(0.16), { steps: 4 }); await page.mouse.up()
  await expect(page.getByText('Nothing is wholly inside that box.')).toBeVisible()
  await expect(page.getByText('Draw a box round the objects to pick')).toBeHidden()
  expect(errors).toEqual([])
})
