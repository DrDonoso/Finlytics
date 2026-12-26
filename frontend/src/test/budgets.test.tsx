import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { MemoryRouter } from 'react-router'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { createQueryClient } from '../api/queryClient'
import type { BudgetOverview } from '../api/types'
import NotificationBell from '../components/NotificationBell'
import { NotificationsProvider } from '../contexts/NotificationsContext'
import { ToastProvider } from '../contexts/ToastContext'
import { LanguageProvider, type Lang } from '../i18n'
import en from '../i18n/en'
import es from '../i18n/es'
import BudgetsPage from '../pages/BudgetsPage'

const path = '/api/budgets'
const writes: { method: string; path: string; type: string | null; body: unknown }[] = []
let enabled = false
let limit: number | null = null

const server = setupServer(
  http.get('/api/categories', () => HttpResponse.json([{ id: 1, name: 'Groceries', name_es: null }])),
  http.get(path, ({ request }) => {
    const month = new URL(request.url).searchParams.get('month')!
    const data: BudgetOverview = { month, alerts_enabled: enabled, groups: [] }
    if (month === '2026-12' && limit != null) {
      data.groups.push({
        currency: 'EUR', limit, spent: null, remaining: null,
        first_date: null, last_date: null, latest_date: '2026-11-08', complete: false, missing_accounts: 1,
        categories: [{ category_id: 1, limit, spent: null, remaining: null, used_pct: null, status: 'unknown' }],
      })
    }
    return HttpResponse.json(data)
  }),
  http.get(`${path}/suggestions`, () => HttpResponse.json([{
    category_id: 1, currency: 'EUR', amount: 160, skipped_months: 1,
    history: [{ month: '2026-10', spent: 120 }, { month: '2026-09', spent: 200 }],
  }])),
  http.all(`${path}/*`, async ({ request }) => {
    const url = new URL(request.url).pathname
    const body = request.method === 'DELETE' ? null : await request.json()
    writes.push({ method: request.method, path: url, type: request.headers.get('Content-Type'), body })
    if (url.endsWith('/alerts')) {
      enabled = !!body && typeof body === 'object' && 'enabled' in body && body.enabled === true
      return HttpResponse.json({ enabled })
    }
    limit = body && typeof body === 'object' && 'amount' in body ? Number(body.amount) : null
    return HttpResponse.json({ category_id: 1 })
  }),
  http.get('/api/notifications', () => HttpResponse.json([{
    id: 1, title_key: 'notif.budget_100', title_args: {}, body_key: 'notif.budget',
    body_args: { category: 'Groceries' }, action_link: '/budgets?month=2026-12', read_at: null,
    created_at: '2026-12-01T09:00:00Z', severity: 'warning',
  }])),
  http.get('/api/notifications/unread-count', () => HttpResponse.json({ count: 1 })),
)

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
beforeEach(() => { writes.length = 0; enabled = false; limit = 400 })
afterEach(() => { server.resetHandlers(); localStorage.clear() })

function show(lang: Lang) {
  localStorage.setItem('finlytics_lang', lang)
  const client = createQueryClient()
  client.setDefaultOptions({ queries: { retry: false } })
  render(
    <QueryClientProvider client={client}>
      <LanguageProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={['/budgets?month=2026-12']}>
            <NotificationsProvider><NotificationBell /><BudgetsPage /></NotificationsProvider>
          </MemoryRouter>
        </ToastProvider>
      </LanguageProvider>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

it('never shows a stale allowance and keeps historical months independent', async () => {
  const user = show('en')
  expect(await screen.findByText(en.budgets.latest('08/11/2026'))).toBeVisible()
  expect(screen.queryByText(en.budgets.left)).toBeNull()
  expect(screen.queryByRole('progressbar')).toBeNull()
  expect(screen.getByRole('link', { name: /Groceries/ })).toHaveAttribute(
    'href', '/transactions?from=2026-12-01&to=2026-12-31&category_id=1&currency=EUR&exclude_system=true&flow=expense&view=spending',
  )
  await user.click(screen.getByRole('button', { name: en.monthPickerTriggerLabel('December 2026') }))
  await user.click(screen.getByRole('gridcell', { name: 'November 2026' }))
  expect(await screen.findByText(en.budgets.empty)).toBeVisible()
  expect(screen.queryByText(/400\.00/)).toBeNull()
  expect(writes).toEqual([])
})

it('shows the evidence without applying it and saves the edited suggestion only on approval', async () => {
  const user = show('en')
  await user.click(await screen.findByRole('button', { name: 'Edit limits: Groceries' }))
  const form = within(screen.getByRole('dialog'))
  expect(await form.findByText('October 2026')).toBeVisible()
  expect(form.getByText('September 2026')).toBeVisible()
  expect(form.getByText(en.budgets.skipped(1))).toBeVisible()
  expect(form.getByText('€120.00')).toHaveClass('private')
  const input = form.getByLabelText(en.budgets.limit)
  expect(input).toHaveValue('400.00')
  await user.click(form.getByRole('button', { name: /Use suggestion/ }))
  expect(input).toHaveValue('160.00')
  await user.clear(input)
  await user.type(input, '180.50')
  expect(writes).toEqual([])
  await user.click(form.getByRole('button', { name: en.tableSaveRow }))
  expect(await screen.findAllByText('€180.50')).toHaveLength(2)
  expect(writes).toEqual([{
    method: 'PUT', path: `${path}/2026-12/1`, type: 'application/json', body: { amount: 180.5, currency: 'EUR' },
  }])
})

it('keeps manual entry available without history and preserves Spanish input on failure', async () => {
  limit = null
  server.use(
    http.get(`${path}/suggestions`, () => new HttpResponse(null, { status: 503 })),
    http.put(`${path}/2026-12/1`, () => new HttpResponse(null, { status: 409 }), { once: true }),
  )
  const user = show('es')
  await screen.findByText(es.budgets.empty)
  await user.click(screen.getByRole('button', { name: es.budgets.add }))
  const form = within(screen.getByRole('dialog'))
  await user.selectOptions(form.getByLabelText(es.filterCategory), '1')
  expect(await form.findByText(/503/)).toBeVisible()
  const save = form.getByRole('button', { name: es.tableSaveRow })
  await user.click(save)
  expect(form.getByText(es.bills.invalidAmount)).toBeVisible()
  const input = form.getByLabelText(es.budgets.limit)
  await user.type(input, '1.234,50')
  await user.click(save)
  expect(await form.findByText(/409/)).toBeVisible()
  expect(input).toHaveValue('1.234,50')
  await user.click(save)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(writes[0].body).toEqual({ amount: 1234.5, currency: 'EUR' })
  await user.click(screen.getByRole('button', { name: es.notifPanelTitle }))
  expect(screen.getByText(es.budgets.reachedTitle)).toBeVisible()
  expect(screen.getByText('Alimentación', { selector: '.notif-item__body-text' })).toBeVisible()
})

it('opts into both alerts and removes only the selected limit after confirmation', async () => {
  const user = show('en')
  const toggle = await screen.findByRole('checkbox', { name: en.budgets.alerts })
  expect(toggle).not.toBeChecked()
  await user.click(toggle)
  await waitFor(() => expect(toggle).toBeChecked())
  expect(writes[0]).toEqual({ method: 'PUT', path: `${path}/alerts`, type: 'application/json', body: { enabled: true } })
  await user.click(screen.getByRole('button', { name: 'Edit limits: Groceries' }))
  await user.click(screen.getByRole('button', { name: en.budgets.remove }))
  const confirmation = within(screen.getByRole('dialog', { name: en.budgets.remove }))
  expect(confirmation.getByText(en.budgets.removePrompt('Groceries', 'December 2026'))).toBeVisible()
  expect(writes).toHaveLength(1)
  await user.click(confirmation.getByRole('button', { name: en.budgets.remove }))
  expect(await screen.findByText(en.budgets.empty)).toBeVisible()
  expect(writes[1]).toMatchObject({ method: 'DELETE', path: `${path}/2026-12/1` })
})
