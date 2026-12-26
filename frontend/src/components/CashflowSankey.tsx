import { useMemo, useCallback, useState } from 'react'
import { Sankey, ResponsiveContainer, Tooltip } from 'recharts'
import type { SankeyLinkProps, SankeyNodeProps, TooltipContentProps } from 'recharts'
import type { Category, CashflowSummary, LedgerView } from '../api/types'
import { useT, categoryLabel, formatCurrency, ledgerLabels } from '../i18n'
import { IconAlert, IconLoading, IconChartBar, IconArrowUp, IconArrowDown } from './icons'
import { useMediaQuery } from '../hooks/useMediaQuery'
import Money from './Money'

type NodeType = 'income' | 'center' | 'expense'

interface SankeyNodeDatum {
  name: string
  type: NodeType
  amount: number
  category_id?: number
}

/** Recharts keeps every field of an input node on its laid-out node, but only types its own. */
type LaidOutNode = SankeyNodeProps['payload'] & SankeyNodeDatum

// Custom link renderer — creates smooth ribbon between nodes
function SankeyLink(props: SankeyLinkProps) {
  const {
    sourceX, targetX, sourceY, targetY,
    sourceControlX, targetControlX, linkWidth, payload,
  } = props
  if (!linkWidth) return <path />

  const isIncome = (payload.source as LaidOutNode).type === 'income'
  const fill   = isIncome ? 'rgba(var(--income-rgb), 0.16)'  : 'rgba(var(--expense-rgb), 0.12)'
  const stroke = isIncome ? 'rgba(var(--income-rgb), 0.32)'  : 'rgba(var(--expense-rgb), 0.22)'
  const half = linkWidth / 2

  return (
    <path
      d={`M${sourceX},${sourceY + half}
          C${sourceControlX},${sourceY + half} ${targetControlX},${targetY + half} ${targetX},${targetY + half}
          L${targetX},${targetY - half}
          C${targetControlX},${targetY - half} ${sourceControlX},${sourceY - half} ${sourceX},${sourceY - half}Z`}
      fill={fill}
      stroke={stroke}
      strokeWidth={1}
    />
  )
}

function SankeyTooltip({ active, payload, currency }: Partial<TooltipContentProps<number, string>> & { currency?: string }) {
  const { lang } = useT()
  if (!active || !payload?.length) return null
  const p = payload[0]
  const amount = p.payload?.payload?.amount ?? p.value ?? 0
  const name   = p.name ?? p.payload?.payload?.name ?? ''
  return (
    <div style={{
      background: 'var(--surface)',
      border: '1px solid var(--border)',
      borderRadius: 8,
      padding: '8px 12px',
      fontSize: 12,
      boxShadow: '0 2px 8px rgba(0,0,0,0.1)',
    }}>
      <div style={{ fontWeight: 600, marginBottom: 2, color: 'var(--text)' }}>{name}</div>
      <div className="private" style={{ color: 'var(--text-muted)' }}>{formatCurrency(amount, lang, currency)}</div>
    </div>
  )
}

interface Props {
  view?: LedgerView
  data: CashflowSummary | null
  currency?: string
  loading: boolean
  error: string | null
  categories: Category[]
  selectedCategoryId?: number
  onCategoryClick: (id: number | undefined) => void
}

export default function CashflowSankey({ data, view, currency, loading, error, categories, selectedCategoryId, onCategoryClick }: Props) {
  const { t, lang, formatCurrency: fmtCur } = useT()
  const labels = ledgerLabels(t, view)
  const title = view === 'spending' ? `${labels.income} / ${labels.expense}` : t.chartCashflow
  const compact = useMediaQuery('(max-width: 950px)')
  const [expanded, setExpanded] = useState(false)

  const sankeyData = useMemo(() => {
    if (!data || (data.income.length === 0 && data.expense.length === 0)) return null

    function resolveCategoryId(canonicalName: string): number | undefined {
      return categories.find(c => c.name === canonicalName)?.id
    }

    const translations = Object.fromEntries(categories.filter(c => c.name_es).map(c => [c.name, c.name_es!]))
    const incomeNodes: SankeyNodeDatum[] = data.income.map(i => ({
      name:        categoryLabel(i.category, lang, translations),
      type:        'income' as const,
      amount:      i.amount,
      category_id: resolveCategoryId(i.category),
    }))
    const centerIdx = incomeNodes.length
    const centerNode: SankeyNodeDatum = {
      name:   t.cashflowNode,
      type:   'center' as const,
      amount: data.total_income,
    }
    const expenseNodes: SankeyNodeDatum[] = data.expense.map(e => ({
      name:        categoryLabel(e.category, lang, translations),
      type:        'expense' as const,
      amount:      e.amount,
      category_id: resolveCategoryId(e.category),
    }))

    const nodes: SankeyNodeDatum[] = [...incomeNodes, centerNode, ...expenseNodes]
    const links = [
      ...data.income.map((item, i) => ({
        source: i,
        target: centerIdx,
        value:  item.amount,
      })),
      ...data.expense.map((item, i) => ({
        source: centerIdx,
        target: centerIdx + 1 + i,
        value:  item.amount,
      })),
    ]
    return { nodes, links, incomeNodes, expenseNodes }
  }, [data, lang, t.cashflowNode, categories])

  // Custom node renderer with clickable labels and enlarged hit areas
  const renderSankeyNode = useCallback((props: SankeyNodeProps) => {
    const { x, y, width, height } = props
    const payload = props.payload as LaidOutNode | undefined
    if (x == null || y == null || !payload) return null

    const isCenter    = payload.type === 'center'
    const isIncome    = payload.type === 'income'
    const isClickable = !isCenter && payload.category_id !== undefined
    const isSelected  = isClickable && selectedCategoryId === payload.category_id
    const isDimmed    = selectedCategoryId !== undefined && isClickable && !isSelected

    // Node fill using CSS vars (interpreted by the browser during paint)
    const nodeColor = isIncome ? 'var(--income-fill)' : isCenter ? 'var(--primary)' : 'var(--expense-fill)'

    // Label positioning
    const onRight     = payload.type === 'expense'
    const labelX      = isCenter ? x + width / 2 : onRight ? x + width + 8 : x - 8
    const labelAnchor = isCenter ? 'middle' : onRight ? 'start' : 'end'

    // For two-line labels: center the block vertically on the node's midpoint
    // Line 1 at baseY, line 2 at baseY + 14px
    const lineBaseY = y + height / 2 - 7

    const handleClick = () => {
      if (!isClickable) return
      onCategoryClick(selectedCategoryId === payload.category_id ? undefined : payload.category_id)
    }

    // Transparent hit area around the label text (~160 × 36 px)
    const hitW = 162
    const hitH = 38
    const hitX = onRight
      ? labelX - 4
      : Math.max(0, labelX - hitW + 4)
    const hitY = lineBaseY - 10

    return (
      <g>
        {/* ── Node rectangle ── */}
        <rect
          x={x}
          y={y}
          width={width}
          height={Math.max(height, 1)}
          rx={3}
          fill={nodeColor}
          fillOpacity={isDimmed ? 0.22 : 0.88}
          stroke={isSelected ? nodeColor : 'none'}
          strokeWidth={isSelected ? 3 : 0}
          onClick={isClickable ? handleClick : undefined}
          style={{ cursor: isClickable ? 'pointer' : 'default' }}
        />

        {/* ── Center node: single label above ── */}
        {isCenter && (
          <text
            x={labelX}
            y={y - 10}
            textAnchor={labelAnchor}
            fontSize={12}
            fontWeight={600}
            fill="var(--text)"
            style={{ pointerEvents: 'none' }}
          >
            {payload.name}
          </text>
        )}

        {/* ── Income / Expense: two-line label + enlarged hit area ── */}
        {!isCenter && (
          <g
            onClick={isClickable ? handleClick : undefined}
            style={{ cursor: isClickable ? 'pointer' : 'default' }}
          >
            {/* Transparent click target */}
            {isClickable && (
              <rect
                x={hitX}
                y={hitY}
                width={hitW}
                height={hitH}
                fill="transparent"
              />
            )}
            {/* Category name */}
            <text
              x={labelX}
              y={lineBaseY}
              textAnchor={labelAnchor}
              fontSize={11}
              fontWeight={isSelected ? 700 : 500}
              fill="var(--text)"
              style={{ pointerEvents: 'none' }}
            >
              {payload.name}
            </text>
            {/* Amount */}
            <text
              x={labelX}
              y={lineBaseY + 14}
              textAnchor={labelAnchor}
              fontSize={10}
              fill="var(--text-muted)"
              className="private"
              style={{ pointerEvents: 'none' }}
            >
              {fmtCur(payload.amount, currency)}
            </text>
          </g>
        )}
      </g>
    )
  }, [selectedCategoryId, onCategoryClick, fmtCur, currency])

  return (
    <div className="card cashflow-card">
      <h2 className="card-title">{title}</h2>

      {error && (
        <div className="state-box error">
          <IconAlert size={18} />
          <span>{error}</span>
        </div>
      )}

      {!error && loading && (
        <div className="state-box">
          <IconLoading size={18} />
          <span>{t.loading}</span>
        </div>
      )}

      {!error && !loading && !sankeyData && (
        <div className="state-box">
          <IconChartBar size={18} />
          <span>{t.noDataPeriod}</span>
        </div>
      )}

      {!error && !loading && sankeyData && data && (
        <div>
          <div className="cashflow-totals">
            <span style={{ color: 'var(--income)' }}>
              <IconArrowUp size={13} /> <Money value={data.total_income} currency={currency} /> {labels.income}
            </span>
            <span style={{ color: 'var(--expense)' }}>
              <IconArrowDown size={13} /> <Money value={data.total_expense} currency={currency} /> {labels.expense}
            </span>
            <span>{t.kpiNet} <Money value={data.total_income - data.total_expense} currency={currency} signed /></span>
          </div>
          <details className="cashflow-list" open={compact}>
            <summary>{t.tableColCategory} · {labels.income} / {labels.expense}</summary>
            <div>
              {[sankeyData.incomeNodes, sankeyData.expenseNodes].map(nodes => nodes.length > 0 && (
                <div key={nodes[0].type}>
                  <h3>{nodes[0].type === 'income' ? labels.income : labels.expense}</h3>
                  {[...nodes].sort((a, b) => b.amount - a.amount).map(node => (
                    <button key={node.category_id ?? node.name} type="button" disabled={node.category_id == null}
                      aria-pressed={node.category_id != null && node.category_id === selectedCategoryId}
                      onClick={() => onCategoryClick(selectedCategoryId === node.category_id ? undefined : node.category_id)}>
                      <span>{node.name}</span>
                      <Money value={node.amount} currency={currency} />
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </details>
          {compact && (
            <button type="button" className="btn-secondary" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? t.cashflowCollapse : t.cashflowExpand}
            </button>
          )}
          {(!compact || expanded) && (
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- keyboard access to the scrollable diagram
          <section className="sankey-scroll-wrapper" tabIndex={0} aria-label={title}>
            <div className="sankey-inner">
              <ResponsiveContainer width="100%" height={Math.max(390, Math.max(data.income.length, data.expense.length) * 40 + 64)}>
                <Sankey
                  data={sankeyData}
                  node={renderSankeyNode}
                  link={SankeyLink}
                  nodePadding={34}
                  nodeWidth={14}
                  margin={{ left: 172, right: 172, top: 32, bottom: 32 }}
                  sort={false}
                >
                  <Tooltip content={<SankeyTooltip currency={currency} />} />
                </Sankey>
              </ResponsiveContainer>
            </div>
          </section>
          )}
        </div>
      )}
    </div>
  )
}
