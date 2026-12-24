import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { errorMessage } from '../api/errors'
import { queryKeys, useCategories } from '../api/queries'
import type { Category } from '../api/types'
import CardHeader from '../components/CardHeader'
import CategoryBadge from '../components/CategoryBadge'
import { financeLink } from '../components/FinanceNav'
import Money from '../components/Money'
import QueryFailure from '../components/QueryFailure'
import {
  IconAlert, IconArrowLeft, IconArrowRight, IconCheck, IconClose, IconFileText, IconInfo, IconLock, IconRefresh,
} from '../components/icons'
import { categoryLabel, demoGuide, useT } from '../i18n'
import { formatMonth } from '../utils'
import { confirmSampleStatement, reviewSampleStatement, sampleStatement } from './store'
import './guidedImport.css'

const { account, period, rows, duplicate, suggestion } = sampleStatement
const ledgerUrl = financeLink('/transactions', {
  from: rows[0].date, to: rows[rows.length - 1].date, account_id: account.id, tags: [],
})

function StatementCard({ review, categories, activeId, decided }: {
  review: ReturnType<typeof reviewSampleStatement>
  categories: Category[]
  activeId?: number
  decided: boolean
}) {
  const { lang, locale } = useT()
  const guide = demoGuide[lang]
  const date = new Intl.DateTimeFormat(locale, { day: '2-digit', month: 'short' })
  return (
    <section className="card guide-statement">
      <div className="guide-document">
        <IconFileText size={32} />
        <div>
          <CardHeader title={guide.statement} />
          <p>{account.name} · {formatMonth(period.from.slice(0, 7), locale)}</p>
        </div>
      </div>
      <ul className="guide-rows">
        {review.rows.map(row => {
          const flagged = row.id === duplicate.id && !decided
          return (
            <li key={row.id} data-active={row.id === activeId || undefined} className={row.skipped ? 'skipped' : undefined}>
              <time dateTime={row.date}>{date.format(new Date(`${row.date}T00:00:00`))}</time>
              <strong>{row.merchant}</strong>
              {flagged || row.skipped ? (
                <span className="guide-flag">
                  {row.skipped ? <IconCheck /> : <IconAlert />}{row.skipped ? guide.skipped : guide.duplicate}
                </span>
              ) : (
                <CategoryBadge label={categoryLabel(row.category, lang)} color={categories.find(c => c.name === row.category)?.color} />
              )}
              <Money value={-row.costCents / 100} className="guide-amount" />
            </li>
          )
        })}
      </ul>
      <div role="status" aria-atomic="true" className="guide-total">
        <span>{guide.expenses(review.included.length)}</span>
        <Money value={review.expense} />
      </div>
      <p className="guide-reset"><IconInfo />{guide.reset}</p>
    </section>
  )
}

export default function GuidedImportPage() {
  const { t, lang, locale } = useT()
  const guide = demoGuide[lang]
  const client = useQueryClient()
  const categories = useCategories()
  const [index, setIndex] = useState(0)
  const [category, setCategory] = useState(suggestion.category)
  const [skipDuplicate, setSkipDuplicate] = useState(false)
  const review = reviewSampleStatement(category, skipDuplicate)
  const steps = [
    { key: 'inspect', title: guide.inspect, text: guide.inspectHelp },
    { key: 'category', title: guide.category, text: guide.categoryHelp(suggestion.merchant, categoryLabel('Subscriptions', lang)), activeId: suggestion.id },
    { key: 'duplicate', title: guide.coffee, text: guide.coffeeHelp(duplicate.merchant), activeId: duplicate.id },
    { key: 'review', title: guide.review, text: guide.reviewHelp },
  ]
  const done = index === steps.length
  const step = done
    ? { key: 'done', title: guide.done, text: guide.doneHelp(formatMonth(period.from.slice(0, 7), locale)), activeId: undefined }
    : steps[index]
  const heading = useRef<HTMLHeadingElement>(null)
  const prompt = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const target = index === 0 ? heading.current : prompt.current
    target?.focus()
  }, [index])

  function restart() {
    setCategory(suggestion.category)
    setSkipDuplicate(false)
    setIndex(0)
  }

  function chooseDuplicate(skip: boolean) {
    setSkipDuplicate(skip)
    setIndex(index + 1)
  }

  function confirm() {
    confirmSampleStatement(category, skipDuplicate)
    for (const queryKey of [queryKeys.transactionsAll, ['summary'], queryKeys.accounts, queryKeys.categories, queryKeys.tags]) {
      void client.invalidateQueries({ queryKey })
    }
    setIndex(index + 1)
  }

  return (
    <main className="dashboard guided-import">
      <div className="page-heading">
        <h1 ref={heading} tabIndex={-1}>{guide.title}</h1>
        <span className="guide-privacy"><IconLock />{guide.privacy}</span>
      </div>
      <div className="guide-layout">
        <StatementCard review={review} categories={categories.data ?? []} activeId={step.activeId}
          decided={done || step.key === 'review'} />
        <section className="guide-coach">
          <div className="guide-meta">
            <span>{done ? guide.link : guide.step(index + 1, steps.length)}</span>
            <Link to="/" aria-label={guide.exit} title={guide.exit}><IconClose size={20} /></Link>
          </div>
          <div className="guide-progress" aria-hidden="true">
            {steps.map(({ key }, i) => <span key={key} className={i <= index ? 'filled' : undefined} />)}
          </div>
          <CardHeader title={
            <span ref={prompt} tabIndex={-1} aria-describedby="guide-instructions">{step.title}</span>
          } />
          <p id="guide-instructions">{step.text}</p>
          {step.key === 'category' && (
            categories.isError ? <QueryFailure message={errorMessage(categories.error, t)} retry={categories.refetch} />
              : categories.isPending ? <p role="status">{t.loading}</p> : (
                <div className="guide-category">
                  <label htmlFor="guide-category">{t.tableColCategory} · {suggestion.merchant}</label>
                  <select id="guide-category" value={category} onChange={event => setCategory(event.target.value)}>
                    {categories.data.map(c => <option key={c.id} value={c.name}>{categoryLabel(c.name, lang)}</option>)}
                  </select>
                </div>
              )
          )}
          <div className="guide-actions">
            {done ? (
              <>
                <Link className="btn-primary" to={financeLink('/finances', { ...period, tags: [] })}>
                  {t.viewFinances}<IconArrowRight />
                </Link>
                <Link className="btn-secondary" to={ledgerUrl}>{t.btnViewTransactions}</Link>
              </>
            ) : step.key === 'duplicate' ? (
              <>
                <button type="button" className="btn-primary" onClick={() => chooseDuplicate(true)}>{guide.omit}<IconArrowRight /></button>
                <button type="button" className="btn-secondary" onClick={() => chooseDuplicate(false)}>{guide.keep}</button>
              </>
            ) : step.key === 'review' ? (
              <button type="button" className="btn-primary" onClick={confirm}>{guide.confirm}<IconCheck /></button>
            ) : (
              <button type="button" className="btn-primary" onClick={() => setIndex(index + 1)}
                disabled={step.key === 'category' && !categories.isSuccess}>{t.wizardNext}<IconArrowRight /></button>
            )}
          </div>
          {index > 0 && (
            <div className="guide-nav">
              {!done && <button className="card-link" type="button" onClick={() => setIndex(index - 1)}><IconArrowLeft />{t.wizardBack}</button>}
              <button className="card-link" type="button" onClick={restart}><IconRefresh />{guide.restart}</button>
            </div>
          )}
        </section>
      </div>
    </main>
  )
}
