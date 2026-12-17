// Photographs the Try it fixture (visual/fixture.tsx, built into visual/out/) at the widths a container is drawn at,
// 380, 280 and 200 px, light and dark, for every case (`CASES`). Writes PNGs to visual/shots/ and fails when a page
// is wider than its window or the page threw.
//
//   node visual/shoot.mjs        (after `bunx vite build --config visual/vite.config.ts`; see .github/workflows/visual.yml)
//
// The built page is answered from visual/out/ by Playwright itself (`context.route`) under a made-up address: no
// server is started and no port is taken.

import { existsSync, statSync } from 'node:fs'
import { dirname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium } from 'playwright'

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, 'out')
const shots = join(here, 'shots')
const origin = 'http://fixture.invalid/'
const fixture = `${origin}visual/index.html`

async function answer(route) {
  const path = normalize(join(out, decodeURIComponent(new URL(route.request().url()).pathname)))
  const file = path.endsWith(sep) ? join(path, 'index.html') : path
  if (!file.startsWith(out + sep) || !existsSync(file) || !statSync(file).isFile()) return route.fulfill({ status: 404 })
  return route.fulfill({ path: file })
}

const SIZES = [380, 280, 200]
const THEMES = ['light', 'dark']
const CASES = ['idle', 'several', 'none', 'branch', 'installing', 'first', 'running', 'concerned', 'moved', 'draft', 'question', 'found', 'failed', 'checklist', 'no-list', 'look', 'shots']

const browser = await chromium.launch()
const wrong = []
try {
  for (const theme of THEMES) {
    for (const name of CASES) {
      for (const width of SIZES) {
        const context = await browser.newContext({ viewport: { width, height: 640 }, deviceScaleFactor: 2, colorScheme: theme })
        await context.route(`${origin}**`, answer)
        const page = await context.newPage()
        const errors = []
        page.on('pageerror', (error) => errors.push(error.message))
        await page.goto(`${fixture}?case=${name}&theme=${theme}`)
        await page.waitForSelector('[data-try-page]')
        await page.waitForTimeout(150)
        const wide = await page.evaluate(() => document.documentElement.scrollWidth)
        if (wide > width) wrong.push(`${name} ${theme} ${width}: the page is ${wide} px wide`)
        /* A change's words that do not fit are cut with an ellipsis, and whole in the tooltip. */
        const cut = await page.evaluate(() =>
          [...document.querySelectorAll('[data-choose]')].map((button) => {
            const span = button.querySelector('span')
            return { ellipsis: span ? getComputedStyle(span).textOverflow === 'ellipsis' : false, tip: button.getAttribute('title') === span?.textContent }
          }),
        )
        for (const one of cut) {
          if (!one.ellipsis) wrong.push(`${name} ${theme} ${width}: a change's words are not cut with an ellipsis`)
          if (!one.tip) wrong.push(`${name} ${theme} ${width}: a change has no whole-title tooltip`)
        }
        /* The views a change concerns: each one's reason wraps whole under its button, and the section is what is shown. */
        if (name === 'concerned') {
          const reasons = await page.evaluate(() => [...document.querySelectorAll('[data-view-why]')].map((line) => line.scrollWidth <= line.clientWidth))
          if (reasons.length === 0 || reasons.some((fits) => !fits)) wrong.push(`${name} ${theme} ${width}: a view's reason is missing or wider than the page`)
          await page.locator('[aria-label="Views"]').scrollIntoViewIfNeeded()
        }
        /* The checklist: a note open on a line with no answer yet, nothing cut, and the panel is what is shown. */
        if (name === 'checklist') {
          await page.locator('[data-line="f"] [aria-label="Note"]').click()
          const over = await page.evaluate(() => [...document.querySelectorAll('[data-checklist], [data-checklist] *')].some((one) => one.tagName !== 'INPUT' && one.getBoundingClientRect().right > window.innerWidth))
          if (over) wrong.push(`${name} ${theme} ${width}: part of the checklist is past the edge`)
          const panel = page.locator('[data-checklist]')
          await page.setViewportSize({ width, height: Math.ceil((await panel.boundingBox()).height) + 40 })
          await panel.scrollIntoViewIfNeeded()
        }
        /* What to look at first: before its press there is no picture; after it every one fits, whole or large, and no press is cut. */
        if (name === 'look') {
          if (await page.locator('img').count()) wrong.push(`${name} ${theme} ${width}: a picture is there before its press`)
          const panel = page.locator('[data-look]')
          await page.screenshot({ path: join(shots, `${name}-before-${theme}-${width}.png`) })
          await page.getByText('Show 6 of 8').click()
          await page.waitForFunction(() => document.querySelectorAll('[data-look] img').length === 5)
          await page.locator('[data-picture]').first().click()
          const over = await page.evaluate(() => [...document.querySelectorAll('[data-look], [data-look] *')].filter((one) => one.getBoundingClientRect().right > window.innerWidth || (one.tagName === 'BUTTON' && !one.matches('[data-picture]') && one.scrollWidth > one.clientWidth)).length)
          if (over) wrong.push(`${name} ${theme} ${width}: ${over} parts of what to look at are cut or past the edge`)
          await page.setViewportSize({ width, height: Math.ceil((await panel.boundingBox()).height) + 40 })
          await panel.scrollIntoViewIfNeeded()
        }
        /* CI's pictures: the first press lists the archives and shows no picture, the second opens one; nothing is cut. */
        if (name === 'shots') {
          const panel = page.locator('[data-look]')
          const fits = async (when) => {
            const over = await page.evaluate(() => [...document.querySelectorAll('[data-look], [data-look] *')].filter((one) => one.getBoundingClientRect().right > window.innerWidth || (one.tagName === 'BUTTON' && !one.matches('[data-picture]') && one.scrollWidth > one.clientWidth)).length)
            if (over) wrong.push(`${name} ${theme} ${width}: ${over} parts are cut or past the edge, ${when}`)
            await page.setViewportSize({ width, height: Math.ceil((await panel.boundingBox()).height) + 40 })
            await panel.scrollIntoViewIfNeeded()
          }
          await page.getByText('See pictures').first().click()
          await page.waitForFunction(() => document.querySelectorAll('[data-archive]').length === 5)
          if (await page.locator('img').count()) wrong.push(`${name} ${theme} ${width}: a picture is there before its archive's press`)
          await fits('listed')
          await page.screenshot({ path: join(shots, `${name}-listed-${theme}-${width}.png`) })
          await page.getByRole('button', { name: /^Download: header-shots/ }).click()
          await page.waitForFunction(() => document.querySelectorAll('[data-archive] img').length === 6)
          await page.getByRole('button', { name: /^Show: ui-states-shots/ }).click()
          await page.getByText(/no longer keeps these pictures/).waitFor()
          await fits('opened')
        }
        if (name === 'no-list') await page.locator('[data-checklist]').scrollIntoViewIfNeeded()
        for (const error of errors) wrong.push(`${name} ${theme} ${width}: ${error}`)
        await page.screenshot({ path: join(shots, `${name}-${theme}-${width}.png`) })
        await context.close()
      }
    }
  }
} finally {
  await browser.close()
}
if (wrong.length) {
  console.error(wrong.join('\n'))
  process.exit(1)
}
console.log(`${THEMES.length * CASES.length * SIZES.length} pictures in visual/shots/`)
