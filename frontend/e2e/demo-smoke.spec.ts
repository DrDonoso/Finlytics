import { expect, test as base, type Locator, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import en, { demoGuide as enGuide } from '../src/i18n/en'
import es, { demoGuide as esGuide } from '../src/i18n/es'

/** What can go wrong without the page showing it: an exception a boundary
 *  swallowed, a chunk that failed to load, or a request the demo does not serve
 *  (its catch-all answers 501 and logs an error). Collected for every test and
 *  asserted empty once the test body has finished. */
const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, provide) => {
      const problems: string[] = []
      page.on('pageerror', error => problems.push(`uncaught: ${error.message}`))
      page.on('console', message => {
        if (message.type() === 'error') problems.push(`console: ${message.text()}`)
      })
      page.on('response', response => {
        if (response.status() >= 400) problems.push(`HTTP ${response.status()} ${response.url()}`)
      })
      await provide(problems)
      expect(problems).toEqual([])
    },
    { auto: true },
  ],
})

/** A screen that failed, or is showing only part of what it should. */
const DEGRADED = [
  '.state-box.error',
  '.state-box[role="alert"]',
  '.dashboard-kpi-hero__notice',
  '.dashboard-kpi-breakdown__missing',
  '.inv-partial-banner',
  '.inv-snapshot-partial',
].join(', ')

/** Every route DemoRoutes exposes (App.tsx), and whether it shows amounts. */
const ROUTES = [
  { path: '/', money: true },
  { path: '/demo/import', money: true },
  { path: '/finances', money: true },
  { path: '/transactions', money: true },
  { path: '/transactions?transfers=confirmed', money: true },
  { path: '/budgets', money: true },
  { path: '/analytics', money: true },
  { path: '/subscriptions', money: true },
  { path: '/investments', money: true },
  { path: '/investments/indexa-capital', money: true },
  { path: '/investments/fidelity-espp', money: true },
  { path: '/mortgage', money: true },
  { path: '/settings/appearance', money: false },
  { path: '/settings/about', money: false },
]

/** The demo keeps its session in memory, so every page load starts signed out
 *  and the login form renders in place of the requested route. */
async function signIn(page: Page, label = 'Log in') {
  await page.locator('#auth-username').fill('demo')
  await page.locator('#auth-password').fill('demo')
  await page.getByRole('button', { name: label, exact: true }).click()
  await expect(page.locator('.app-shell')).toBeVisible()
}

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.map(({ id, impact, nodes }) => ({
    id,
    impact,
    targets: nodes.map(node => node.target),
  }))).toEqual([])
}

for (const { path, money } of ROUTES) {
  test(`${path} renders its data`, async ({ page }) => {
    await page.goto(path)
    await signIn(page)

    await expect(page.locator('h1')).toHaveCount(1)
    await expect(page.locator('.icon-spin')).toHaveCount(0)
    await expect(page.getByText('Loading…', { exact: true })).toHaveCount(0)
    // An unknown path would have been redirected to the dashboard by now.
    await expect(page).toHaveURL(url => url.pathname + url.search === path)
    await expect(page.locator(DEGRADED)).toHaveCount(0)
    if (money) {
      await expect(page.locator('.private').filter({ hasText: '€', visible: true }).first()).toBeVisible()
    }
    await expectAccessible(page)
  })
}

for (const [path, rows, sticky] of [
  ['/transactions', ['.tx-table tbody tr'], '.td-amount'],
  ['/mortgage', ['.mortgage-schedule__year', '.mortgage-schedule__month'], 'td:first-child'],
] as const) {
  test(`sticky cells follow the row highlight on ${path}`, async ({ page }) => {
    await page.goto(path)
    await signIn(page)
    await page.mouse.move(0, 0)
    for (const selector of rows) {
      const row = page.locator(selector).first()
      const cell = row.locator(sticky)
      const resting = await cell.evaluate(el => getComputedStyle(el).backgroundColor)
      await row.locator('td').nth(1).hover()
      const highlighted = await row.evaluate(async el => {
        await Promise.all(el.getAnimations().map(animation => animation.finished))
        return getComputedStyle(el).backgroundColor
      })
      expect(highlighted).not.toBe(resting)
      await expect(cell).toHaveCSS('background-color', highlighted)
    }
  })
}

for (const lang of ['en', 'es']) {
  test(`Fidelity KPIs fit their cards at desktop and mobile widths in ${lang}`, async ({ page }) => {
    await page.addInitScript(language => localStorage.setItem('finlytics_lang', language), lang)
    await page.goto('/investments/fidelity-espp')
    await signIn(page, lang === 'en' ? 'Log in' : 'Iniciar sesión')
    const grid = page.locator('.kpi-grid')
    await expect(grid.locator('.kpi-card')).toHaveCount(4)

    for (const width of [1920, 1440, 1152, 936, 768, 600, 390, 320]) {
      await page.setViewportSize({ width, height: 1080 })
      await expect.poll(async () => grid.locator('.kpi-card').evaluateAll(cards =>
        cards.flatMap(card => {
          const bounds = card.getBoundingClientRect()
          const style = getComputedStyle(card)
          const left = bounds.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft)
          const right = bounds.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight)
          return Array.from(card.querySelectorAll('.kpi-label, .kpi-value, .kpi-sub')).flatMap(content => {
            const range = document.createRange()
            range.selectNodeContents(content)
            const text = range.getBoundingClientRect()
            const lineHeight = parseFloat(getComputedStyle(content).lineHeight)
            const outside = text.width > 0 && (text.left < left - 1 || text.right > right + 1)
            const wrappedValue = content.classList.contains('kpi-value')
              && content.getBoundingClientRect().height > lineHeight + 1
            return outside || wrappedValue ? [content.textContent] : []
          })
        }),
      ), { message: `KPI content should fit without wrapping values at ${width}px` }).toEqual([])

      const { gridRight, cardsRight } = await grid.evaluate(element => ({
        gridRight: element.getBoundingClientRect().right,
        cardsRight: Math.max(...Array.from(element.children, card => card.getBoundingClientRect().right)),
      }))
      expect(cardsRight, `No empty KPI columns at ${width}px`).toBeCloseTo(gridRight, 0)
    }
    await expectAccessible(page)
  })
}

async function moneyCents(amount: Locator) {
  const text = await amount.innerText()
  expect(text).toContain('€')
  return Number.parseInt(text.replace(/[^\d-]/g, ''), 10)
}

test('the spending view excludes only the linked pair and opens both sides read-only', async ({ page }) => {
  await page.goto('/finances')
  await signIn(page)
  const totals = page.locator('.period-values')
  const expense = await moneyCents(totals.locator('.expense'))
  const income = await moneyCents(totals.locator('.income'))
  await page.getByRole('button', { name: en.chartCashflow, exact: true }).click()
  await expect.poll(() => moneyCents(totals.locator('.expense'))).toBe(expense + 30000)
  expect(await moneyCents(totals.locator('.income'))).toBe(income + 30000)
  await page.getByRole('button', { name: en.transfers.spending }).click()
  await page.setViewportSize({ width: 320, height: 844 })
  await page.getByRole('link', { name: en.transfers.excluded(2) }).click()
  await expect(page.locator('.transfer-card')).toHaveCount(1)
  await expect(page.locator('.transfer-card button')).toHaveCount(0)
  await expect(page.locator('.transfer-leg .private')).toHaveText(['-€300.00', '+€300.00'])
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await expectAccessible(page)
})

test('skipping, restarting and leaving the import walkthrough do not change Home', async ({ page }) => {
  await page.goto('/')
  await signIn(page)
  const expense = page.locator('.home-page .period-values .expense')
  const before = await moneyCents(expense)
  await page.getByRole('button', { name: enGuide.skip }).click()
  await page.getByRole('link', { name: enGuide.link }).click()
  const next = page.getByRole('button', { name: en.wizardNext, exact: true })
  await next.click()
  const category = page.getByRole('combobox', { name: /Nube Datos/ })
  await category.selectOption('Subscriptions')
  await next.click()
  await page.getByRole('button', { name: enGuide.omit }).click()
  await page.getByRole('button', { name: enGuide.restart }).click()
  await expect(page.locator('.guide-total .num')).toHaveText('€70.59')
  await next.click()
  await expect(category).toHaveValue('Other')
  await page.getByRole('link', { name: enGuide.exit }).click()
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('link', { name: enGuide.link })).toBeVisible()
  expect(await moneyCents(expense)).toBe(before)
})

for (const [lang, width] of [['en', 1280], ['es', 390]] as const) {
  test(`guided import updates the same ledger, categories and Home in ${lang} at ${width}px`, async ({ page, problems }) => {
    const [t, guide] = lang === 'en' ? [en, enGuide] : [es, esGuide]
    const subscriptions = lang === 'en' ? 'Subscriptions' : 'Suscripciones'
    await page.setViewportSize({ width, height: 844 })
    await page.addInitScript(language => localStorage.setItem('finlytics_lang', language), lang)
    page.on('filechooser', () => problems.push('File chooser opened in guided import'))
    page.on('request', request => {
      const path = new URL(request.url()).pathname
      if (path.startsWith('/api/imports') || (path.startsWith('/api/') && request.method() !== 'GET' && path !== '/api/auth/login')) {
        problems.push(`Unexpected demo request: ${request.method()} ${path}`)
      }
    })
    page.on('response', response => {
      if (new URL(response.url()).pathname.startsWith('/api/') && !response.fromServiceWorker()) {
        problems.push(`API request escaped the demo worker: ${response.url()}`)
      }
    })
    await page.goto('/')
    await signIn(page, t.authLoginBtn)
    const home = page.locator('.topbar-logo-link')
    const expense = page.locator('.home-page .period-values .expense')
    const net = page.locator('.home-page .period-net')
    const before = { expense: await moneyCents(expense), net: await moneyCents(net) }
    await page.getByRole('link', { name: t.viewFinances }).click()
    const expand = page.locator('.cat-card .card-link')
    await expand.click()
    const subscriptionTotal = page.locator('.cat-card .rank-row').filter({ hasText: subscriptions }).locator('.private')
    const originalSubscriptions = await moneyCents(subscriptionTotal)
    const monthUrl = page.url()
    await home.click()

    const tour = page.locator('.guided-import')
    const next = tour.getByRole('button', { name: t.wizardNext })
    const confirm = tour.getByRole('button', { name: guide.confirm })
    const total = tour.getByRole('status')
    async function reviewCategory() {
      await expect(tour.locator('h1')).toBeFocused()
      await expect(tour.locator('input[type=file]')).toHaveCount(0)
      await expect(tour.getByRole('listitem')).toHaveCount(4)
      await expect(total.locator('.num')).toHaveText(lang === 'en' ? '€70.59' : '70,59 €')
      await next.press('Enter')
      const category = tour.getByRole('combobox', { name: /Nube Datos/ })
      await expect(category).toBeVisible()
      await page.keyboard.press('Tab')
      await expect(category).toBeFocused()
      await category.selectOption('Subscriptions')
      await next.press('Enter')
      await expect(tour.getByRole('listitem').filter({ hasText: 'Nube Datos' })).toContainText(subscriptions)
      await expect(tour.getByRole('listitem').filter({ hasText: guide.duplicate })).toContainText('Café Central')
    }

    await page.getByRole('link', { name: guide.start }).press('Enter')
    await reviewCategory()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await expectAccessible(page)
    await tour.getByRole('button', { name: guide.omit }).press('Enter')
    await expect(total).toContainText(guide.expenses(3))
    await expect(total.locator('.num')).toHaveText(lang === 'en' ? '€58.09' : '58,09 €')
    await confirm.press('Enter')
    await tour.getByRole('link', { name: t.viewFinances }).click()
    await expect(page).toHaveURL(monthUrl)
    await expand.click()
    await expect.poll(() => moneyCents(subscriptionTotal)).toBe(originalSubscriptions + 299)
    await home.click()
    await expect.poll(() => moneyCents(expense)).toBe(before.expense + 5809)
    expect(await moneyCents(net)).toBe(before.net - 5809)

    await page.getByRole('link', { name: guide.link }).click()
    await reviewCategory()
    await tour.getByRole('button', { name: guide.keep }).click()
    await expect(total).toContainText(guide.expenses(4))
    expect(await moneyCents(total.locator('.num'))).toBe(7059)
    await confirm.click()
    await tour.getByRole('link', { name: t.btnViewTransactions }).click()
    await expect(page).toHaveURL(/\/transactions\?from=.*&to=.*&account_id=/)
    const rows = page.locator('.ledger-entry, .tx-table tbody tr')
    await expect(rows.filter({ hasText: 'Café Central' })).toHaveCount(2)
    await expect(rows.filter({ hasText: 'Nube Datos' })).toContainText(subscriptions)
    await home.click()
    await expect.poll(() => moneyCents(expense)).toBe(before.expense + 7059)
    await page.reload()
    await signIn(page, t.authLoginBtn)
    await expect(page.getByRole('link', { name: guide.start })).toBeVisible()
    expect(await moneyCents(expense)).toBe(before.expense)
    expect(await moneyCents(net)).toBe(before.net)
  })
}

test('a Fidelity import link cannot open a write dialog in the demo', async ({ page }) => {
  await page.goto('/investments/fidelity-espp?import=1')
  await signIn(page)
  await expect(page.locator('.kpi-card')).toHaveCount(4)
  await expect(page.getByRole('dialog', { name: 'Import Fidelity lots' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Import CSV|Import now/ })).toHaveCount(0)
})

test('the assistant answers from the demo data', async ({ page }) => {
  await page.goto('/')
  await signIn(page)

  await page.getByRole('button', { name: 'Open the assistant' }).click()
  const panel = page.getByRole('dialog', { name: 'Talk to your finances' })
  await panel.getByRole('button', { name: 'How much did I spend last month?' }).click()

  const stop = panel.getByRole('button', { name: 'Stop' })
  await expect(stop).toBeVisible()
  await expect(stop).toBeHidden({ timeout: 30_000 })
  await expect(panel.locator('.assistant-msg--assistant').last()).toContainText('€')
  await expect(panel.locator('.assistant-error')).toHaveCount(0)
  await expectAccessible(page)
  await panel.locator('.assistant-msg-tools summary').click()
  const links = panel.getByRole('link', { name: 'View matching transactions' })
  await expect(links).toHaveCount(2)
  await expect(links.first()).toHaveAttribute('href', /\/transactions\?from=\d{4}-\d{2}-01&to=\d{4}-\d{2}-\d{2}/)
  await expect(links.first()).toHaveAttribute('href', /view=spending/)
  await expect(links.last()).toHaveAttribute('href', /flow=expense/)
  await links.first().click()
  await expect(panel).toBeHidden()
  await expect(page).toHaveURL(/\/transactions\?from=/)
  await page.locator('.privacy-btn').click()
  await page.locator('.assistant-launcher').click()
  await expect(panel.locator('.assistant-messages')).toHaveCount(0)
  await panel.getByRole('button', { name: 'Show chat until closed' }).click()
  await expect(panel.locator('.assistant-msg--assistant')).toContainText('€')
  await page.keyboard.press('Escape')
  await page.locator('.assistant-launcher').click()
  await expect(panel.locator('.assistant-msg--assistant')).toHaveCount(0)
})

for (const lang of ['en', 'es']) {
  test(`budgets show the overrun, history and exact ledger on mobile in ${lang}`, async ({ page }) => {
    const t = lang === 'en' ? en : es
    await page.clock.setFixedTime(new Date('2026-12-23T12:00:00Z'))
    await page.addInitScript(language => localStorage.setItem('finlytics_lang', language), lang)
    await page.goto('/budgets')
    await signIn(page, t.authLoginBtn)
    await expect(page.locator('.budget-row')).toHaveCount(3)
    expect(await moneyCents(page.locator('.budget-spent'))).toBe(67000)
    expect(await moneyCents(page.locator('.budget-total .private').last())).toBe(75000)
    const over = page.locator('.budget-row[data-state="over"]')
    await expect(over).toContainText(t.budgets.over)
    await expect(over).toContainText('110')
    expect(await moneyCents(over.locator('.budget-result .private'))).toBe(1500)
    await expect(page.getByRole('button', { name: t.budgets.edit })).toHaveCount(0)
    await expect(page.locator('#budget-alerts')).toHaveCount(0)
    for (const width of [1280, 820, 390, 320]) {
      await page.setViewportSize({ width, height: 850 })
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
    await expectAccessible(page)
    await page.locator('.privacy-btn').click()
    await expect(over.locator('.budget-result .private')).toHaveCSS('filter', 'blur(7px)')
    await page.getByRole('button', { name: t.budgets.suggestions }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(t.filterCategory).selectOption('1')
    await expect(dialog.locator('dd .private')).toHaveCount(4)
    await expect(dialog.getByRole('button', { name: t.tableSaveRow })).toHaveCount(0)
    await expectAccessible(page)
    await page.keyboard.press('Escape')
    await page.locator('.privacy-btn').click()
    await over.getByRole('link').click()
    await expect(page).toHaveURL(/\/transactions\?from=2026-12-01&to=2026-12-31/)
    await expect(page.locator('.ledger-entry')).toHaveCount(1)
    expect(await moneyCents(page.locator('.tx-total--expense .private'))).toBe(16500)
    await page.locator('.ledger-entry').click()
    await page.locator('dialog .btn-primary').click()
    await page.locator('dialog .amount-cell input').fill('150')
    await page.locator('dialog .btn-primary').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.goBack()
    await expect(page.locator('.budget-row[data-state="reached"]')).toContainText(t.budgets.reached)
    expect(await moneyCents(page.locator('.budget-spent'))).toBe(65500)
  })

  test(`subscription agenda and history are read-only and accessible in ${lang}`, async ({ page }) => {
    const t = lang === 'en' ? en : es
    await page.clock.setFixedTime(new Date('2026-12-23T12:00:00Z'))
    await page.addInitScript(language => localStorage.setItem('finlytics_lang', language), lang)
    await page.goto('/subscriptions')
    await signIn(page, t.authLoginBtn)
    await expect(page.locator('.bill-event')).toHaveCount(4)
    await expect(page.locator('.bill-soon')).toContainText('15')
    await expect(page.getByRole('button', { name: t.bills.add })).toHaveCount(0)
    await expect(page.getByRole('link', { name: t.bills.alerts })).toHaveCount(0)
    for (const width of [1280, 820, 390, 320]) {
      await page.setViewportSize({ width, height: 850 })
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
    await expectAccessible(page)
    await page.locator('.bill-rise button').click()
    const dialog = page.getByRole('dialog', { name: 'Streaming Nébula' })
    await expect(dialog.getByText(t.bills.history)).toBeVisible()
    await expect(dialog.getByRole('button', { name: t.bills.edit })).toHaveCount(0)
    await expectAccessible(page)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await page.getByRole('button', { name: t.stmtsNext }).click()
    await expect(page.locator('.bill-event')).toHaveCount(3)
  })

  test(`finances and the ledger fit without losing the selected account in ${lang}`, async ({ page }) => {
    await page.addInitScript(language => localStorage.setItem('finlytics_lang', language), lang)
    await page.goto('/finances')
    await signIn(page, lang === 'en' ? 'Log in' : 'Iniciar sesión')
    await expect(page.locator('.rank-row').first()).toBeVisible()
    await page.locator('.filter-tag-toggle').click()
    await expect(page.locator('.tag-toggle-btn').first()).toBeVisible()
    await page.locator('.filter-bar select').last().selectOption({ index: 1 })
    await expect(page.locator('.filter-chip').first()).toContainText('Cuenta')
    const id = new URL(page.url()).searchParams.get('account_id')
    expect(id).toBeTruthy()
    for (const width of [1440, 1280, 820, 768, 600, 390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
    await expect(page.locator('.filter-bar-body')).toBeHidden()
    await expect(page.locator('.filter-chip').first()).toBeVisible()
    await expect(page.locator('.hm-cell[tabindex="0"]')).toHaveCount(1)
    const days = page.locator('button.hm-cell')
    const headers = await page.locator('.calendar-days > span').evaluateAll(labels => labels.map(span => span.getBoundingClientRect().top))
    expect(headers).toHaveLength(7)
    expect(new Set(headers).size).toBe(1)
    await days.first().focus()
    await page.keyboard.press('ArrowRight')
    await expect(days.nth(1)).toBeFocused()
    await expect(page.locator('.selected-day')).toContainText('€')
    await page.locator('.mobile-ledger-link').click()
    await expect(page.locator('.ledger-entry').first()).toBeVisible()
    const search = new URL(page.url()).searchParams
    expect(search.get('account_id')).toBe(id)
    expect(search.get('from')).toBeTruthy()
    expect(search.get('to')).toBeTruthy()
    await expect(page.locator('.btn-create-rule')).toHaveCount(0)
    await page.locator('.ledger-actions select').selectOption('amount:asc')
    await expect(page.locator('.ledger-list')).toHaveAttribute('aria-busy', 'false')
    await page.locator('.ledger-entry').first().click()
    await expect(page.locator('dialog .ledger-detail')).toBeVisible()
    await page.locator('dialog .btn-primary').click()
    await expect(page.locator('dialog .amount-cell input')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('dialog')).toHaveCount(0)
    for (const width of [320, 390, 820, 1199, 1280]) {
      await page.setViewportSize({ width, height: 844 })
      await page.evaluate(() => window.scrollTo(0, 0))
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      const amount = page.locator('.td-amount:visible').first()
      await expect(amount).toBeInViewport({ ratio: 1 })
      expect(await amount.evaluate(element => {
        const range = document.createRange()
        range.selectNodeContents(element)
        return range.getBoundingClientRect().height <= parseFloat(getComputedStyle(element).lineHeight) + 1
      })).toBe(true)
    }
  })
}

test('Home uses the available width for a third column without stretching the compact layouts', async ({ page }) => {
  await page.goto('/')
  await signIn(page)
  const home = page.locator('.home-page')
  await expect(home.locator('.period-summary')).toBeVisible()
  await expect(home.locator('.mortgage-snapshot')).toBeVisible()

  const layout = () => home.evaluate(main => {
    const box = (name: string) => main.querySelector(`.${name}`)!.getBoundingClientRect()
    const hero = box('dashboard-kpi-hero')
    const month = box('period-summary')
    const trend = box('trend-card')
    const accounts = box('dashboard-accounts-card')
    const portfolio = box('inv-snapshot-card')
    const mortgage = box('mortgage-snapshot')
    return {
      width: main.clientWidth,
      available: main.parentElement!.clientWidth,
      gap: Math.round(month.left - hero.right),
      threeAcross: trend.top === hero.top && trend.left > month.right,
      secondRow: accounts.top > hero.bottom && accounts.top === portfolio.top && portfolio.top === mortgage.top,
      bottom: mortgage.bottom,
    }
  })
  for (const [width, limit, wide] of [[1440, 1400, false], [1920, 1700, false], [2560, 2200, true], [3440, 2800, true]] as const) {
    await page.setViewportSize({ width, height: 1080 })
    const sizes = await layout()
    expect(sizes.width).toBe(Math.min(limit, sizes.available))
    expect(sizes.threeAcross).toBe(wide)
    expect(sizes.secondRow).toBe(wide)
    if (wide) {
      expect(sizes.gap).toBeGreaterThanOrEqual(24)
      expect(sizes.bottom).toBeLessThanOrEqual(1080)
    }
  }
  await page.setViewportSize({ width: 2100, height: 1080 })
  expect((await layout()).threeAcross).toBe(false)
  await page.locator('.hamburger-btn').click()
  await expect.poll(async () => (await layout()).threeAcross).toBe(true)
})

test('wide Finances places the monthly calendar beside rankings but gives longer series a full row', async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1440 })
  await page.goto('/finances')
  await signIn(page)
  await expect(page.locator('.calendar-days')).toBeVisible()
  const positions = () => page.locator('.finances-page').evaluate(main => {
    const ranking = main.querySelector('.charts-row-category')!.getBoundingClientRect()
    const calendar = main.querySelector('.heatmap-card')!.getBoundingClientRect()
    const plot = main.querySelector('.heatmap-outer')!
    return {
      beside: calendar.top === ranking.top && calendar.left > ranking.right,
      below: calendar.top > ranking.bottom && calendar.width === ranking.width,
      fits: plot.scrollWidth <= plot.clientWidth,
    }
  })
  expect(await positions()).toMatchObject({ beside: true, fits: true })
  await page.locator('.filter-group-period select').selectOption('6m')
  await expect(page.locator('.calendar-weeks')).toBeVisible()
  expect(await positions()).toMatchObject({ below: true, fits: true })
})

test('the full Indexa returns table fits beside allocations including in euro mode', async ({ page }) => {
  await page.setViewportSize({ width: 2240, height: 1200 })
  await page.goto('/investments/indexa-capital')
  await signIn(page)
  const table = page.locator('.returns-matrix-wrap')
  await expect(table).toBeVisible()
  await page.locator('.returns-matrix-header .inv-toggle-btn').last().click()
  await expect(table.locator('.private').filter({ hasText: '€' }).first()).toBeVisible()
  expect(await table.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('the mobile drawer and disclosure controls work from the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/analytics')
  await signIn(page)
  await expect(page.locator('.overtime-card .recharts-bar-rectangle').first()).toBeVisible()
  await expect(page.locator('.overtime-card .recharts-bar-rectangle')).toHaveCount(12)
  await page.locator('.filter-bar-toggle').click()
  await page.locator('.filter-group-period select').selectOption('lastMonth')
  await expect(page.getByRole('heading', { name: 'Daily activity' })).toBeVisible()
  await expect(page.locator('.cashflow-list button').first()).toBeVisible()
  await expect(page.locator('.sankey-inner')).toHaveCount(0)
  await page.getByRole('button', { name: 'View full diagram' }).click()
  await expect(page.locator('.sankey-inner')).toBeVisible()
  const more = page.getByRole('button', { name: 'More', exact: true })
  await more.click()
  await expect(page.locator('.sidebar-nav a').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
  await expect(page.locator('.sidebar')).toHaveAttribute('inert', '')
})

test('the version stays below a scrolling menu and opens the notes on desktop and mobile', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 480 })
  await page.goto('/settings/appearance')
  await expect(page.getByRole('button', { name: 'Language: English' })).toBeVisible()
  await signIn(page)
  const sidebar = page.locator('.sidebar')
  const version = sidebar.getByRole('button', { name: /Up to date · See what's new/ })
  await expect(version).toBeInViewport({ ratio: 1 })
  await expect(version.locator('.wn-version-dot[data-state="current"]')).toBeVisible()
  await version.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toHaveAccessibleName(en.whatsNewTitle)
  await expect(dialog.getByRole('status').filter({ hasText: en.versionCurrent })).toBeVisible()
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(version).toBeFocused()

  await page.getByRole('button', { name: 'Language: English' }).click()
  await page.getByRole('option', { name: 'Español' }).click()
  await page.setViewportSize({ width: 390, height: 480 })
  const more = page.getByRole('button', { name: es.navMore, exact: true })
  await more.click()
  const mobileVersion = sidebar.getByRole('button', { name: /Al día · Ver novedades/ })
  await expect(mobileVersion).toBeInViewport({ ratio: 1 })
  await mobileVersion.click()
  await expect(sidebar).toHaveAttribute('inert', '')
  await expect(dialog).toHaveAccessibleName(es.whatsNewTitle)
  await expect(dialog.getByRole('status').filter({ hasText: es.versionCurrent })).toBeVisible()
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
})

for (const lang of ['es', 'en']) {
  test(`account labels, balances and portfolio values stay visible at small widths in ${lang}`, async ({ page }) => {
    await page.addInitScript(language => localStorage.setItem('finlytics_lang', language), lang)
    await page.goto('/')
    await signIn(page, lang === 'en' ? 'Log in' : 'Iniciar sesión')
    await expect(page.locator('.dashboard-accounts-table tbody tr').first()).toBeVisible()
    await expect(page.locator('.net-chart a')).toHaveCount(6)
    for (const width of [1440, 1280, 820, 390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      const clipped = await page.locator('.dashboard-accounts-table tbody tr').evaluateAll(rows => rows.some(row => {
        const name = row.querySelector('.account-identity')!.getBoundingClientRect()
        const avg = row.querySelector('.account-average')!.getBoundingClientRect()
        const net = row.querySelector('.account-net .num')!.getBoundingClientRect()
        return (name.bottom > avg.top && name.right > avg.left) || name.right > net.left || net.right > window.innerWidth
      }))
      expect(clipped, `overlapping account text at ${width}px`).toBe(false)
    }
    for (const route of ['indexa-capital', 'fidelity-espp']) {
      await page.locator(`.inv-snapshot-provider[href="/investments/${route}"]`).click()
      const holdings = page.locator('.responsive-holdings')
      await expect(holdings.locator('tbody tr').first()).toBeVisible()
      const columns = holdings.locator('thead th:visible')
      await expect(columns).toHaveCount(3)
      expect(await columns.last().evaluate(th => th.getBoundingClientRect().right)).toBeLessThanOrEqual(320)
      await holdings.locator('.column-toggle').click()
      expect(await columns.count()).toBeGreaterThan(3)
      await page.locator('.topbar-logo-link').click()
      await expect(page.locator('.home-grid')).toBeVisible()
    }
  })
}

test.describe('prepayment help on touchscreens', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 850 } })

  test('tapping a question mark explains the other option without selecting it', async ({ page }) => {
    await page.goto('/mortgage')
    await signIn(page)
    await page.getByRole('button', { name: en.mortgagePrepaymentAdd, exact: true }).tap()
    const dialog = page.getByRole('dialog', { name: en.mortgageSimulatorTitle })
    const help = dialog.getByRole('button', { name: en.mortgageSimModeHelp(en.mortgageModeReducePayment) })
    await help.tap()
    await expect(dialog.getByText(en.mortgageModeReducePaymentInfo)).toBeInViewport({ ratio: 1 })
    await help.tap()
    await expect(dialog.getByText(en.mortgageModeReducePaymentInfo)).toBeHidden()
    await expect(dialog.getByRole('button', { name: en.mortgageModeReduceTerm, exact: true })).toHaveAttribute('aria-pressed', 'true')
  })
})

for (const width of [1280, 390, 320]) {
  test(`the prepayment dialog is accessible and dismisses safely at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 })
    await page.goto('/mortgage')
    await signIn(page)
    const opener = page.getByRole('button', { name: 'Simulate prepayment', exact: true })
    await opener.click()
    const dialog = page.getByRole('dialog', { name: 'Prepayment simulator' })
    await expect(dialog.locator('.modal')).toBeInViewport({ ratio: 1 })
    await opener.evaluate(element => element.focus())
    await expect(opener).not.toBeFocused()
    expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true)

    if (width <= 600) {
      const bottom = await dialog.locator('.modal').evaluate(element => element.getBoundingClientRect().bottom)
      expect(bottom).toBeCloseTo(850, 0)
    }
    await dialog.getByLabel('Amount to prepay', { exact: true }).fill('5.000,00')
    await dialog.getByLabel('Alternative annual return (%)').fill('4')
    const reduce = dialog.getByRole('button', { name: en.mortgageModeReducePayment, exact: true })
    await reduce.click()
    await dialog.getByRole('button', { name: 'Simulate', exact: true }).click()
    await expect(dialog.getByText('Interest saved', { exact: true })).toBeVisible()
    await expect(dialog.getByText(en.mortgageSimNewPayment)).toBeInViewport()
    const chart = dialog.locator('.mortgage-sim__chart')
    await expect(chart.locator('.recharts-line-curve')).toHaveCount(3)
    await expect(chart.getByText(en.mortgageSimInvested, { exact: true })).toBeVisible()
    const verdict = dialog.getByText(en.mortgageSimInvestAhead)
    await verdict.scrollIntoViewIfNeeded()
    await expect(verdict).toBeInViewport()
    const chartBottom = await chart.evaluate(el => el.getBoundingClientRect().bottom)
    expect(await verdict.evaluate(el => el.getBoundingClientRect().top)).toBeGreaterThan(chartBottom)
    await expect.poll(() => dialog.locator('.modal-body').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
    await expectAccessible(page)
    for (const [mode, text] of [
      [en.mortgageModeReduceTerm, en.mortgageModeReduceTermInfo],
      [en.mortgageModeReducePayment, en.mortgageModeReducePaymentInfo],
    ]) {
      const selector = dialog.getByRole('button', { name: mode, exact: true })
      const help = dialog.getByRole('button', { name: en.mortgageSimModeHelp(mode) })
      const tip = dialog.getByText(text)
      await expect(help).toHaveText('?')
      await help.hover()
      await expect(tip).toBeInViewport({ ratio: 1 })
      const box = await selector.boundingBox()
      const badge = await help.locator('span').boundingBox()
      const panel = await tip.boundingBox()
      if (!box || !badge || !panel) throw new Error(`Missing ${mode} or its help`)
      expect(badge.x + badge.width / 2).toBeCloseTo(box.x + box.width, 0)
      expect(badge.y + badge.height / 2).toBeCloseTo(box.y, 0)
      await page.mouse.move(panel.x + panel.width / 2, panel.y + panel.height / 2, { steps: 16 })
      await expect(tip).toBeVisible()
      await page.mouse.move(0, 0)
      await expect(tip).toBeHidden()

      await help.hover()
      await expect(tip).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(tip).toBeHidden()
      await help.click()
      await expect(tip).toBeHidden()
      await page.mouse.move(0, 0)
      await selector.press('Tab')
      await expect(help).toBeFocused()
      await expect(tip).toBeVisible()
      await page.keyboard.press('Tab')
      await expect(tip).toBeHidden()
      await expect(reduce).toHaveAttribute('aria-pressed', 'true')
      await expect(verdict).toBeVisible()
    }
    await dialog.getByLabel('Amount to prepay', { exact: true }).fill('10000')
    await expect(dialog.getByText('Interest saved', { exact: true })).toBeHidden()
    await expect(verdict).toBeHidden()
    await expect(chart).toBeHidden()
    await expect(dialog.getByRole('button', { name: 'Recalculate' })).toBeEnabled()

    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(opener).toBeFocused()
    await opener.click()
    const bounds = await dialog.getByLabel('Amount to prepay', { exact: true }).boundingBox()
    if (!bounds) throw new Error('The prepayment amount input has no layout box')
    await page.mouse.move(bounds.x + 5, bounds.y + bounds.height / 2)
    await page.mouse.down()
    await page.mouse.move(1, 1)
    await page.mouse.up()
    await expect(dialog).toBeVisible()
    await page.mouse.click(1, 1)
    await expect(dialog).toHaveCount(0)
    await expect(opener).toBeFocused()
  })
}
