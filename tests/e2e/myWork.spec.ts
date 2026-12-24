// My work in a real browser: a database made by the site as it was before folders and Recently deleted, a map thrown
// away and put back, and a backup of everything made in one browser and loaded in an empty one. Needs the dev server
// (it runs the old code from tests/fixtures/before-my-work). In Edge (E2E_CHANNEL=msedge) Playwright ends any run with
// a download in it with "TargetClosedError" after the tests passed: that is the pair of them, not the site.
import { expect, test, type Browser, type Page } from '@playwright/test'

const watch = (page: Page) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} ${m.location().url}`) })
  return errors
}
/** Two maps with a file and a picture and one mission, saved by the old code before the site itself ever runs here. */
async function oldDatabase(page: Page) {
  await page.goto('/samples/arena.webp')
  await page.evaluate(async () => {
    const at = '/tests/fixtures/before-my-work/', src = '/src/lib/'
    const { db, sha256 } = await import(/* @vite-ignore */ at + 'db.ts'), { saveMission } = await import(/* @vite-ignore */ at + 'missionStore.ts')
    const { newProject } = await import(/* @vite-ignore */ src + 'project.ts'), { newMission } = await import(/* @vite-ignore */ src + 'mission/model.ts')
    for (const [name, sample] of [['Dock yard', 'arena'], ['Rooftop brawl', 'rooftops']]) {
      const picture = await (await fetch(`/samples/${sample}.webp`)).blob(), hash = await sha256(picture), p = newProject(name)
      await db.putBlob(hash, picture)
      p.files[`/files/${hash}.webp`] = { hash, size: picture.size, name: sample + '.webp', type: 'image/webp', origin: 'user' }
      p.settings.sky_texture = `/files/${hash}.webp`
      await db.putProject({ id: p.id, name, updated_at: p.updated_at, project: p, thumbnail: picture })
    }
    await saveMission(newMission('Dock job'))
  })
}
const cards = (page: Page) => page.locator('.work .map-card .title')
const card = (page: Page, name: string) => page.locator('.work .map-card', { hasText: name })

for (const [size, viewport] of [['computer', { width: 1280, height: 900 }], ['phone', { width: 375, height: 812 }]] as const) {
  test(`an old database, folders, Recently deleted and a backup, on a ${size}`, async ({ browser }, info) => {
    const one = await browser.newContext({ viewport }), page = await one.newPage()
    const shot = (p: Page, name: string) => p.screenshot({ path: info.outputPath(name + '.png'), fullPage: true })
    await oldDatabase(page)
    const errors = watch(page)
    await page.goto('/')
    await expect(cards(page)).toHaveCount(3)
    await expect(page.getByRole('link', { name: 'Open Dock yard' }).locator('img')).toBeVisible()

    await page.getByLabel('Folder for Dock yard').selectOption('+')
    await page.getByLabel('Name for a new folder').fill('Clan night')
    await page.getByRole('button', { name: 'Make folder' }).click()
    await expect(page.getByLabel('Folder for Dock yard').locator('option:checked')).toHaveText('Clan night')
    await shot(page, 'my-work')
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

    // Away and back, with everything it had.
    await card(page, 'Dock yard').getByRole('button', { name: 'Delete' }).click()
    await expect(cards(page)).toHaveCount(2)
    const link = '/editor/' + await page.evaluate(async () => (await (await import(/* @vite-ignore */ '/src/lib/myWork.ts' as string)).listBin())[0].id)
    await page.getByText('Recently deleted: 1').click()
    await shot(page, 'recently-deleted')
    await page.reload()
    await expect(cards(page)).toHaveCount(2)
    await page.getByText('Recently deleted: 1').click()
    await page.getByRole('button', { name: 'Put back Dock yard' }).click()
    await expect(cards(page)).toHaveCount(3)
    await expect(page.getByLabel('Folder for Dock yard').locator('option:checked')).toHaveText('Clan night')
    await expect(page.getByRole('link', { name: 'Open Dock yard' }).locator('img')).toBeVisible()

    // A link to it while it is deleted offers it back, then opens it.
    await card(page, 'Dock yard').getByRole('button', { name: 'Delete' }).click()
    await expect(cards(page)).toHaveCount(2)
    await page.goto(link)
    await expect(page.getByRole('heading', { name: 'This map is in Recently deleted' })).toBeVisible()
    await page.getByRole('button', { name: 'Put it back' }).click()
    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 60_000 })
    await page.goto('/missions')
    await expect(cards(page)).toHaveText(['Dock job'])
    await shot(page, 'missions')
    await page.goto('/')

    await page.getByRole('button', { name: 'Back up everything…' }).click()
    const saved = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Make the backup' }).click()
    const file = info.outputPath('everything.zip')
    await (await saved).saveAs(file)
    await expect(page.getByText(/The backup is in your downloads: 2 maps and 1 mission/)).toBeVisible()
    await shot(page, 'backed-up')

    // An empty browser: through "Open or import…", as a new player would find it.
    const { channel, launchOptions } = info.project.use, second = await browser.browserType().launch({ channel, ...launchOptions })
    const two = await second.newContext({ viewport }), empty = await two.newPage(), errors2 = watch(empty)
    await empty.goto('/')
    await expect(empty.getByRole('heading', { level: 1 })).toContainText('maps in your browser')
    await empty.locator('.work').getByRole('button', { name: 'Open or import…' }).click()
    const chooser = empty.waitForEvent('filechooser')
    await empty.getByRole('button', { name: 'Backup or project file…' }).click()
    await (await chooser).setFiles(file)
    await expect(empty.getByText('Added 2 maps and 1 mission.')).toBeVisible()
    await empty.getByRole('button', { name: 'OK', exact: true }).click()
    await expect(cards(empty)).toHaveCount(3)
    await expect(empty.getByLabel('Folder for Dock yard').locator('option:checked')).toHaveText('Clan night')
    await expect(empty.getByRole('link', { name: 'Open Rooftop brawl' }).locator('img')).toBeVisible()
    await shot(empty, 'loaded')
    await card(empty, 'Rooftop brawl').locator('.title').click()
    await expect(empty.locator('canvas').first()).toBeVisible({ timeout: 60_000 })

    // Again, from the backup's own window: nothing twice.
    await empty.goto('/')
    await empty.getByRole('button', { name: 'Back up everything…' }).click()
    const again = empty.waitForEvent('filechooser')
    await empty.getByRole('button', { name: 'Load a backup…' }).click()
    await (await again).setFiles(file)
    await expect(empty.getByText('were already here, and left alone.')).toBeVisible()
    await empty.getByRole('button', { name: 'OK', exact: true }).click()
    await expect(cards(empty)).toHaveCount(3)
    expect([errors, errors2]).toEqual([[], []])
    await second.close()
  })
}

const empty = async (browser: Browser, viewport = { width: 1280, height: 900 }) => { const c = await browser.newContext({ viewport }), page = await c.newPage(); return { c, page, errors: watch(page) } }

test('a full browser adds no map without its files, and says so', async ({ browser }, info) => {
  // A backup of one map with a file of 3 MB, made in one browser and loaded in another with room for 1.
  const one = await empty(browser)
  await one.page.goto('/')
  const backup = await one.page.evaluate(async () => {
    const src = '/src/lib/'
    const { db, sha256 } = await import(/* @vite-ignore */ src + 'db.ts'), { makeBackup } = await import(/* @vite-ignore */ src + 'backup.ts'), { newProject } = await import(/* @vite-ignore */ src + 'project.ts')
    const bytes = new Uint8Array(3e6)
    for (let i = 0; i < bytes.length; i += 65536) crypto.getRandomValues(bytes.subarray(i, i + 65536))
    const big = new Blob([bytes], { type: 'image/png' }), hash = await sha256(big), p = newProject('Dock yard')
    await db.putBlob(hash, big)
    p.files[`/files/${hash}.png`] = { hash, size: big.size, name: 'sky.png', type: 'image/png', origin: 'user' }
    p.settings.sky_texture = `/files/${hash}.png`
    await db.putProject({ id: p.id, name: p.name, updated_at: p.updated_at, project: p })
    const file: Blob = (await makeBackup()).file
    return new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.readAsDataURL(file) })
  })
  await one.c.close()

  const { c, page, errors } = await empty(browser)
  await page.goto('/')
  const cdp = await c.newCDPSession(page), origin = new URL(page.url()).origin
  const load = async () => {
    await page.locator('.work').getByRole('button', { name: 'Open or import…' }).click()
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Backup or project file…' }).click()
    await (await chooser).setFiles({ name: 'backup.zip', mimeType: 'application/zip', buffer: Buffer.from(backup, 'base64') })
  }
  // (Set before anything big is written: the browser goes on using room it has already given.)
  await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 1e6 })
  await load()
  await expect(page.getByText(/The browser's storage is full\. 0 of the 1 maps and missions in the backup were added/)).toBeVisible()
  await page.screenshot({ path: info.outputPath('full.png') })
  await expect(cards(page)).toHaveCount(0)
  await cdp.send('Storage.overrideQuotaForOrigin', { origin })
  await load()
  await expect(page.getByText('Added 1 map.')).toBeVisible()
  expect(errors).toEqual([])
  await c.close()
})

test('a mission deleted in another tab keeps what was changed here', async ({ browser }, info) => {
  const { c, page, errors } = await empty(browser)
  const shot = (p: Page, name: string) => p.screenshot({ path: info.outputPath(name + '.png') })
  await page.goto('/missions')
  await page.getByRole('button', { name: '+ New mission' }).click()
  await expect(page.getByLabel('Mission name')).toBeVisible()
  const other = await c.newPage()
  await other.goto('/missions')
  await other.locator('.work .map-card').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('This mission is in Recently deleted.')).toBeVisible()
  await page.getByLabel('Mission name').fill('Changed here')
  await page.waitForTimeout(800)
  await shot(page, 'deleted')
  await page.setViewportSize({ width: 375, height: 812 })
  await shot(page, 'deleted-phone')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  await page.getByRole('button', { name: 'Put it back' }).click()
  await expect(page.getByText('The mission is back on My work, and saved.')).toBeVisible()
  await expect(page.getByText('This mission is in Recently deleted.')).toHaveCount(0)
  await other.reload()
  await expect(cards(other)).toHaveText(['Changed here'])
  await other.getByRole('button', { name: 'Back up everything…' }).click()
  await expect(other.getByRole('button', { name: 'Make the backup' })).toBeVisible()
  await shot(other, 'backup-window')
  expect(errors).toEqual([])
  await c.close()
})
