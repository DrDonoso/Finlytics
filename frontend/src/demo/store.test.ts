import { expect, it } from 'vitest'
import { isoDate } from '../utils/dates'
import { buildScenario } from './scenario'
import {
  byAccount, byCategory, confirmSampleStatement, listTransactions, listTransfers, mortgage, overview,
  patchTransaction, recurringPayments, recurringSuggestions, reviewSampleStatement, sampleStatement,
  simulateMortgagePrepayment,
} from './store'

it('excludes the confirmed savings pair only in spending and keeps each account movement', () => {
  const { period } = sampleStatement
  const flow = overview(period)
  const spending = overview({ ...period, view: 'spending' })
  expect(flow.total_expense - spending.total_expense).toBeCloseTo(300)
  expect(flow.total_income - spending.total_income).toBeCloseTo(300)
  expect(spending.net).toBe(flow.net)
  const entries = listTransactions(period).items.filter(tx => tx.transfer_status === 'confirmed')
  expect(entries).toHaveLength(2)
  const [pair] = listTransfers('confirmed', entries[0].id).items
  expect(pair.debit.account).not.toBe(pair.credit.account)
  expect(pair.credit.amount).toBe(-pair.debit.amount)
  expect(listTransactions({ ...period, view: 'spending' }).total).toBe(flow.num_transactions - 2)
})

it('compares the same instalment and investment horizon on either side of the due day', () => {
  const now = new Date()
  const month = isoDate(now).slice(0, 7)
  const next = new Date(now.getFullYear(), now.getMonth() + 1, mortgage().payment_day)
  const simulate = (day: string) => simulateMortgagePrepayment({
    amount: 10000, mode: 'reduce_payment', payment_date: `${month}-${day}`, alt_return_pct: 4,
  })
  const early = simulate('01')
  const late = simulate('28')
  expect(early.after.monthly_payment).toBeLessThan(early.before.monthly_payment)
  expect(early.after.next_payment_date).toBe(isoDate(next))
  expect(early.after.next_payment_date).toBe(early.before.next_payment_date)
  expect(early.after).toEqual(late.after)
  expect(early.alternative_gain).toBeGreaterThan(0)
  expect(early.alternative_gain).toBe(late.alternative_gain)
  expect(early.balance_invested[0]).toMatchObject({ date: `${month}-01`, balance: 10000 })
  expect(early.balance_invested[12].balance).toBe(10400)
  const last = early.balance_invested[early.balance_invested.length - 1]
  expect(last.date).toBe(early.after.end_date)
  expect(last.balance - early.amount).toBeCloseTo(early.alternative_gain!, 2)
})

it('dates the sample in the last complete local month without seeding it into the ledger', () => {
  const { sampleStatement: sample, transactions } = buildScenario(new Date(2027, 0, 1))
  expect(sample.period).toEqual({ from: '2026-12-01', to: '2026-12-31' })
  expect(sample.rows.map(row => row.date)).toEqual(['2026-12-04', '2026-12-05', '2026-12-05', '2026-12-08'])
  const initialIds = new Set(transactions.map(tx => tx.id))
  expect(sample.rows.some(row => initialIds.has(row.id))).toBe(false)
})

it('derives the subscription example, change and utility estimate from the live ledger', () => {
  const { totals, series } = recurringPayments()
  expect(totals).toEqual([{ currency: 'EUR', annual: 1284, monthly: 107 }])
  const streaming = series.find(row => row.increase)!
  expect(streaming.increase).toEqual({ previous: 12.99, current: 15.99, annual_delta: 36 })
  const last = streaming.history[0]
  patchTransaction(last.transaction_id, { amount: -16.99 })
  expect(recurringPayments().totals[0].annual).toBe(1296)
  patchTransaction(last.transaction_id, { amount: -last.amount })
  const [power] = recurringSuggestions()
  expect(power.variable).toBe(true)
  expect(power.amount).toBe(power.history.slice(0, 3).map(row => row.amount).sort((a, b) => a - b)[1])
})

it('previews without writing and replaces just the confirmed sample on replay', () => {
  const { period, account } = sampleStatement
  const card = () => byAccount({}).find(row => row.account === account.name)!.net
  const subscriptions = () => byCategory(period).find(row => row.category === 'Subscriptions')!.amount
  const coffee = () => listTransactions({ ...period, merchant: 'Café Central' }).items
  const before = overview(period)
  const originalNet = card()
  const originalSubscriptions = subscriptions()

  expect(reviewSampleStatement('Subscriptions', false).expense).toBe(70.59)
  expect(reviewSampleStatement('Subscriptions', true).expense).toBe(58.09)
  expect(overview(period)).toEqual(before)
  expect(coffee()).toHaveLength(0)

  const other = listTransactions(period).items[0]
  patchTransaction(other.id, { description: 'Unrelated edit' })
  confirmSampleStatement('Subscriptions', true)
  confirmSampleStatement('Subscriptions', true)
  expect(coffee()).toHaveLength(1)
  expect(overview(period).num_transactions).toBe(before.num_transactions + 3)
  expect(overview(period).total_expense).toBeCloseTo(before.total_expense + 58.09)
  expect(card()).toBeCloseTo(originalNet - 58.09)
  expect(subscriptions()).toBeCloseTo(originalSubscriptions + 2.99)

  confirmSampleStatement('Shopping', false)
  expect(new Set(coffee().map(tx => tx.id)).size).toBe(2)
  expect(overview(period).num_transactions).toBe(before.num_transactions + 4)
  expect(overview(period).net).toBeCloseTo(before.net - 70.59)
  expect(subscriptions()).toBe(originalSubscriptions)

  confirmSampleStatement('Subscriptions', true)
  expect(coffee()).toHaveLength(1)
  expect(card()).toBeCloseTo(originalNet - 58.09)
  expect(listTransactions({ description: 'Unrelated edit' }).items[0].id).toBe(other.id)
})
