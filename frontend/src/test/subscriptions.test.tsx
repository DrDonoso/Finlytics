import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { MemoryRouter } from 'react-router'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { createQueryClient } from '../api/queryClient'
import type { RecurringPayment, RecurringSuggestion, RecurringTerms } from '../api/types'
import NotificationBell from '../components/NotificationBell'
import { NotificationsProvider } from '../contexts/NotificationsContext'
import { ToastProvider } from '../contexts/ToastContext'
import { formatCurrency, LanguageProvider, type Lang } from '../i18n'
import en from '../i18n/en'
import es from '../i18n/es'
import SubscriptionsPage from '../pages/SubscriptionsPage'

const path = '/api/recurring-payments'
const terms: RecurringTerms = {
  name: 'Streaming', account_id: 1, currency: 'EUR', interval_months: 1, anchor_date: '2026-10-02',
  match_text: 'Streaming', amount: 12.99, variable: false, reminder_days: null,
}
const increase = { previous: 12.99, current: 15.99, annual_delta: 36 }
const payment: RecurringPayment = {
  ...terms, id: 7, status: 'active', next_date: '2027-01-02', due_in_month: '2027-01-02',
  current_amount: 15.99, annual_cost: 191.88, increase,
  history: [{ transaction_id: 2, charged_on: '2026-12-03', amount: 15.99, description: 'Streaming debit' }],
}
const suggestion: RecurringSuggestion = {
  ...terms, name: 'Electricity', match_text: 'Power', suggestion_key: 'a'.repeat(64),
  amount: 50, variable: true, next_date: '2027-01-02',
  history: [45, 70, 50].map((amount, index) => ({
    transaction_id: index + 10, charged_on: `2026-${12 - index}-02`, amount, description: `Power ${amount}`,
  })),
}

const requests: { method: string; path: string; type: string | null; body: unknown }[] = []
const server = setupServer(
  http.get('/api/accounts', () => HttpResponse.json([{ id: 1, name: 'Card', currency: 'EUR' }])),
  http.get(path, ({ request }) => {
    const month = new URL(request.url).searchParams.get('month') ?? '2027-01-01'
    return HttpResponse.json({
      today: '2026-12-23', month, series: [{ ...payment, due_in_month: `${month.slice(0, 7)}-02` }],
      totals: [{ currency: 'EUR', annual: 191.88, monthly: 15.99 }],
    })
  }),
  http.get(`${path}/suggestions`, () => HttpResponse.json([suggestion])),
  http.all(`${path}*`, async ({ request }) => {
    requests.push({
      method: request.method, path: new URL(request.url).pathname,
      type: request.headers.get('content-type'), body: await request.json(),
    })
    return HttpResponse.json({ id: 7 })
  }),
  http.get('/api/notifications', () => HttpResponse.json([{
    id: 3, title_key: 'notif.price_increase', title_args: {}, body_key: 'notif.price_increase',
    body_args: { ...increase, name: 'Streaming', currency: 'EUR' }, created_at: '2026-12-03T12:00:00Z',
    severity: 'warning', action_link: '/subscriptions?series=7', read_at: null,
  }])),
  http.get('/api/notifications/unread-count', () => HttpResponse.json({ count: 1 })),
)

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
beforeEach(() => { requests.length = 0 })
afterEach(() => { server.resetHandlers(); localStorage.clear() })

function show(lang: Lang, url = '/subscriptions') {
  localStorage.setItem('finlytics_lang', lang)
  const client = createQueryClient()
  client.setDefaultOptions({ queries: { retry: false } })
  render(
    <QueryClientProvider client={client}>
      <LanguageProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={[url]}>
            <NotificationsProvider>
              <NotificationBell />
              <SubscriptionsPage />
            </NotificationsProvider>
          </MemoryRouter>
        </ToastProvider>
      </LanguageProvider>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

it.each(['en', 'es'] as const)('opens the agenda, price history and private bell amounts in %s', async lang => {
  const t = lang === 'es' ? es : en
  const user = show(lang)
  await user.click(await screen.findByRole('button', { name: t.stmtsNext }))
  expect(await screen.findByText(/^(february|febrero de) 2027$/i)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: `${t.bills.manage}: Streaming` }))
  const dialog = await screen.findByRole('dialog', { name: 'Streaming' })
  expect(within(dialog).getByText('Streaming debit')).toBeVisible()
  await user.click(within(dialog).getByRole('button', { name: t.modalClose }))
  await user.click(screen.getByRole('button', { name: t.notifPanelTitle }))
  const bell = (await screen.findByText('Streaming', { selector: '.notif-item__body-text' }))
  for (const price of [12.99, 15.99, 36]) {
    const amount = formatCurrency(price, lang).replace(/\s/g, ' ')
    expect(within(bell).getByText(text => text.includes(amount))).toHaveClass('private')
  }
})

it('lets the user correct the proposed terms without replacing their matching evidence', async () => {
  const user = show('en')
  await user.click(await screen.findByRole('button', { name: en.bills.review }))
  const form = within(screen.getByRole('dialog'))
  expect(form.getAllByRole('link')).toHaveLength(3)
  expect(form.getByRole('checkbox')).toBeChecked()
  await user.type(form.getByLabelText('Name'), ' bill')
  await user.click(form.getByRole('button', { name: en.bills.confirm }))
  await waitFor(() => expect(requests).toHaveLength(1))
  expect(requests[0]).toEqual({
    method: 'POST', path, type: 'application/json',
    body: { ...terms, name: 'Electricity bill', match_text: 'Power', amount: 50, variable: true, suggestion_key: suggestion.suggestion_key },
  })
  await user.click(await screen.findByRole('button', { name: en.bills.dismiss }))
  await waitFor(() => expect(requests[1]).toEqual({
    method: 'POST', path: `${path}/dismissals`, type: 'application/json', body: { suggestion_key: suggestion.suggestion_key },
  }))
})

it('requires a valid amount and opt-in lead for a manual annual payment in Spanish', async () => {
  const user = show('es')
  const add = await screen.findByRole('button', { name: es.bills.add })
  await waitFor(() => expect(add).toBeEnabled())
  await user.click(add)
  const form = within(screen.getByRole('dialog'))
  const days = form.getByLabelText(es.bills.reminder)
  expect(days).toHaveValue('')
  await user.type(form.getByLabelText(es.accountsCreateLabelName), 'Seguro')
  await user.selectOptions(form.getByLabelText(es.bills.frequency), '12')
  await user.type(days, '1,5')
  await user.click(form.getByRole('button', { name: es.tableSaveRow }))
  expect(form.getByText(es.bills.invalidAmount)).toBeInTheDocument()
  expect(form.getByText(es.bills.invalidDays)).toBeInTheDocument()
  expect(requests).toHaveLength(0)
  await user.clear(days)
  await user.type(days, '15')
  await user.type(form.getByLabelText(es.tableColAmount), '240,00')
  await user.click(form.getByRole('button', { name: es.tableSaveRow }))
  await waitFor(() => expect(requests[0]).toEqual({
    method: 'POST', path, type: 'application/json',
    body: { ...terms, name: 'Seguro', match_text: 'Seguro', amount: 240, interval_months: 12, reminder_days: 15, anchor_date: '2026-12-23' },
  }))
})

it('opens the series linked from an alert and pauses it without changing the ledger', async () => {
  const user = show('en', '/subscriptions?series=7')
  const history = await screen.findByRole('dialog', { name: 'Streaming' })
  await user.click(within(history).getByRole('button', { name: en.bills.pause }))
  await waitFor(() => expect(requests).toEqual([{
    method: 'PATCH', path: `${path}/7/status`, type: 'application/json', body: { status: 'paused' },
  }]))
})

it('edits the current price rather than the old baseline and confirms ending separately', async () => {
  const user = show('en', '/subscriptions?series=7')
  await user.click(await screen.findByRole('button', { name: en.bills.edit }))
  const form = within(await screen.findByRole('dialog', { name: en.bills.edit }))
  expect(form.getByLabelText(en.tableColAmount)).toHaveValue('15.99')
  await user.type(form.getByLabelText(en.bills.reminder), '7')
  await user.click(form.getByRole('button', { name: en.tableSaveRow }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(requests[0]).toEqual({
    method: 'PUT', path: `${path}/7`, type: 'application/json',
    body: { ...terms, amount: 15.99, reminder_days: 7 },
  })
  await user.click(screen.getByRole('button', { name: `${en.bills.manage}: Streaming` }))
  await user.click(await screen.findByRole('button', { name: en.bills.end }))
  const confirmation = within(screen.getByRole('dialog', { name: en.bills.endTitle('Streaming') }))
  expect(requests).toHaveLength(1)
  await user.click(confirmation.getByRole('button', { name: en.bills.end }))
  await waitFor(() => expect(requests[1]).toEqual({
    method: 'PATCH', path: `${path}/7/status`, type: 'application/json', body: { status: 'ended' },
  }))
})

it('never reports zero cost or an empty calendar when the overview fails', async () => {
  server.use(http.get(path, () => HttpResponse.error()))
  show('en')
  expect(await screen.findByRole('alert')).toHaveTextContent(en.errorNetwork)
  expect(screen.queryByText(en.bills.noActive)).toBeNull()
  expect(screen.queryByText(en.bills.annual)).toBeNull()
})
