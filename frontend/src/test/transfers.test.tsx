import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { createQueryClient } from '../api/queryClient'
import type { TransferPair } from '../api/types'
import NotificationBell from '../components/NotificationBell'
import { NotificationsProvider } from '../contexts/NotificationsContext'
import { ToastProvider } from '../contexts/ToastContext'
import { handlers } from '../demo/handlers'
import { LanguageProvider, type Lang } from '../i18n'
import en from '../i18n/en'
import es from '../i18n/es'
import FinancesOverviewPage from '../pages/FinancesOverviewPage'
import TransactionsPage from '../pages/TransactionsPage'

const server = setupServer(...handlers)
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => { server.resetHandlers(); localStorage.clear() })

function show(path: string, lang: Lang = 'es') {
  localStorage.setItem('finlytics_lang', lang)
  render(
    <QueryClientProvider client={createQueryClient()}>
      <LanguageProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>
            <NotificationsProvider>
              <NotificationBell />
              <Routes>
                <Route path="/transactions" element={<TransactionsPage />} />
                <Route path="/finances" element={<FinancesOverviewPage />} />
              </Routes>
            </NotificationsProvider>
          </MemoryRouter>
        </ToastProvider>
      </LanguageProvider>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

const example: TransferPair = {
  id: 7, status: 'pending', days_apart: 5, account_reference: false, competing: false,
  debit: { transaction_id: 1, account: 'Main', description: 'Debit', transaction_date: '2026-11-30', amount: -300, currency: 'EUR' },
  credit: { transaction_id: 2, account: 'Savings', description: 'Credit', transaction_date: '2026-12-05', amount: 300, currency: 'EUR' },
}

it.each(['es', 'en'] as const)('opens pending transfers from the bell without confirming a pair in %s', async lang => {
  const t = lang === 'es' ? es : en
  let read = false
  server.use(
    http.get('/api/notifications', () => HttpResponse.json([{
      id: 8, source: 'transfers', type: 'pending_transfers', severity: 'info',
      title_key: 'notif.pending_transfers', title_args: {},
      body_key: 'notif.pending_transfers', body_args: { count: 1 },
      action_link: '/transactions?transfers=pending', created_at: '2026-12-05T10:00:00Z',
      read_at: read ? '2026-12-05T10:01:00Z' : null,
    }])),
    http.post('/api/notifications/8/read', () => { read = true; return new HttpResponse(null, { status: 204 }) }),
    http.get('/api/transfers', () => HttpResponse.json({ items: [example], total: 1 })),
  )
  const user = show('/transactions', lang)
  await user.click(screen.getByRole('button', { name: t.notifPanelTitle }))
  expect(await screen.findByText(t.notifTypes.transfers.label)).toBeVisible()
  expect(screen.getByText(t.transfers.newPairs(1))).toBeVisible()
  await user.click(screen.getByRole('button', { name: t.notifActionView }))
  expect(await screen.findByRole('button', { name: t.transfers.confirm })).toBeVisible()
  expect(read).toBe(true)
})

it('shows the full pending count, not the number of pairs in the requested page', async () => {
  server.use(http.get('/api/transfers', () => HttpResponse.json({ items: [example], total: 24 })))
  show('/transactions')
  const link = await screen.findByRole('link', { name: es.transfers.review, description: 'Pendientes: 24' })
  expect(link.querySelector('.notif-badge')).toHaveTextContent(/^24$/)
})

it('counts proposals outside the ledger filters and clears the badge after the last decision', async () => {
  const writes: unknown[] = []
  let status = 'pending'
  server.use(
    http.get('/api/transfers', ({ request }) => {
      const params = new URL(request.url).searchParams
      const matches = params.get('status') === status && !params.has('account_id') && !params.has('from')
      return HttpResponse.json({ items: matches ? [{ ...example, status }] : [], total: matches ? 1 : 0 })
    }),
    http.put('/api/transfers/7', async ({ request }) => {
      const body = await request.json()
      writes.push([request.headers.get('Content-Type'), body])
      if (body && typeof body === 'object' && 'status' in body) status = String(body.status)
      return HttpResponse.json({ id: 7, status })
    }),
  )
  const user = show('/transactions?account_id=3&from=2027-01-01')
  const link = await screen.findByRole('link', { name: es.transfers.review, description: 'Pendientes: 1' })
  expect(link.querySelector('.notif-badge')).toHaveTextContent(/^1$/)
  await user.click(link)
  expect(await screen.findByText(es.transfers.uncertain)).toBeVisible()
  expect(screen.getByText(es.transfers.timing(5))).toBeVisible()
  expect(screen.getByRole('link', { name: es.viewFinances })).toHaveAttribute(
    'href', '/finances?from=2026-11-01&to=2026-12-31&view=spending',
  )
  expect(writes).toEqual([])
  await user.click(screen.getByRole('button', { name: es.transfers.confirm }))
  expect(await screen.findByText(es.transfers.effects.confirmed)).toBeVisible()
  await user.click(screen.getByRole('button', { name: es.transfers.undo }))
  await user.click(await screen.findByRole('button', { name: es.transfers.reject }))
  expect(await screen.findByText(es.transfers.effects.rejected)).toBeVisible()
  await user.click(screen.getByRole('link', { name: es.navTransactions }))
  const resolved = await screen.findByRole('link', { name: es.transfers.review })
  expect(resolved.querySelector('.notif-badge')).toBeNull()
  expect(resolved).not.toHaveAttribute('title')
  expect(writes).toEqual([
    ['application/json', { expected_status: 'pending', status: 'confirmed' }],
    ['application/json', { expected_status: 'confirmed', status: 'pending' }],
    ['application/json', { expected_status: 'pending', status: 'rejected' }],
  ])
})

it('keeps a conflicting decision out of the UI and refreshes the review', async () => {
  let active = true
  server.use(
    http.get('/api/transfers', () => HttpResponse.json({
      items: active ? [{ ...example, competing: true }] : [], total: active ? 1 : 0,
    })),
    http.put('/api/transfers/7', () => { active = false; return HttpResponse.json({}, { status: 409 }) }),
  )
  const user = show('/transactions?transfers=pending')
  expect(await screen.findByText(es.transfers.competing)).toBeVisible()
  await user.click(screen.getByRole('button', { name: es.transfers.confirm }))
  expect(await screen.findByRole('alert')).toHaveTextContent(es.transfers.changed)
  expect(await screen.findByText(es.transfers.empty.pending)).toBeVisible()
  expect(screen.queryByText(es.transfers.saved.confirmed)).toBeNull()
})

it('opens finances on spending and carries the selected view into the ledger', async () => {
  const user = show('/finances')
  expect(screen.getByRole('button', { name: es.transfers.spending })).toHaveAttribute('aria-pressed', 'true')
  expect(await screen.findByText(es.transfers.excluded(2))).toBeVisible()
  const expense = () => document.querySelector('.period-values .expense')?.textContent
  const spending = expense()
  await user.click(screen.getByRole('button', { name: es.chartCashflow }))
  await screen.findByText(es.transfers.outflows)
  expect(expense()).not.toBe(spending)
  await waitFor(() => {
    const link = document.querySelector('.period-summary a') as HTMLAnchorElement
    expect(new URL(link.href).searchParams.get('view')).toBe('cashflow')
  })
  await user.click(screen.getByRole('button', { name: es.transfers.spending }))
  await waitFor(() => expect(expense()).toBe(spending))
  await user.click(screen.getByText(es.transfers.excluded(2)))
  expect((await screen.findAllByText(es.transfers.effects.confirmed)).length).toBeGreaterThan(0)
})
