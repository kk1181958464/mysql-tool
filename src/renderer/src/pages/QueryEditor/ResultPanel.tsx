import React, { useEffect, useMemo, useState } from 'react'
import { Tabs, Table, Tag, Button, Dropdown, Empty, Spin } from '../../components/ui'
import { Download, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react'
import { useTabStore, QueryTab } from '../../stores/tab.store'
import { api } from '../../utils/ipc'
import { reportPerfMetric } from '../../utils/perf'
import { ErrorNotice } from '../../components/ErrorNotice'
import { describeError } from '../../utils/error-info'
import type { QueryHistoryItem, QueryStatementResult } from '../../../../shared/types/query'
import { mysqlTypeName } from '../../utils/mysql-type-name'

interface Props {
  tabId: string
}

const RESULT_VIRTUAL_THRESHOLD = 100
const HISTORY_VIRTUAL_THRESHOLD = 12
const QUERY_SLOW_HINT_SECONDS = 8

const ResultRunningView: React.FC<{ startedAt: number | null }> = React.memo(({ startedAt }) => {
  const [elapsedMs, setElapsedMs] = useState(0)

  useEffect(() => {
    if (!startedAt) {
      setElapsedMs(0)
      return
    }
    const update = () => setElapsedMs(Date.now() - startedAt)
    update()
    const timer = window.setInterval(update, 500)
    return () => window.clearInterval(timer)
  }, [startedAt])

  const runningSeconds = Math.max(0, Math.floor(elapsedMs / 1000))
  const showSlowQueryHint = runningSeconds >= QUERY_SLOW_HINT_SECONDS
  return (
    <div style={{ textAlign: 'center', padding: 40 }}>
      <Spin tip={showSlowQueryHint ? `长查询执行中 ${runningSeconds}s` : `执行中 ${runningSeconds}s`} />
      <div style={{ marginTop: 12, color: showSlowQueryHint ? 'var(--warning)' : 'var(--text-muted)', fontSize: 12 }}>
        {showSlowQueryHint ? '数据库仍在执行，必要时可以点击工具栏的取消按钮中止' : '长查询可以点击工具栏的取消按钮中止'}
      </div>
    </div>
  )
})

type StatementKind = 'select' | 'show' | 'describe' | 'explain' | 'ddl' | 'mutation' | 'session' | 'other'

const DDL_PREFIXES = ['ALTER', 'CREATE', 'DROP', 'TRUNCATE', 'RENAME']
const MUTATION_PREFIXES = ['INSERT', 'UPDATE', 'DELETE', 'REPLACE', 'MERGE', 'LOAD', 'CALL']
const SESSION_PREFIXES = ['USE', 'SET']
const ROW_RESULT_PREFIXES = ['SELECT', 'SHOW', 'DESC', 'DESCRIBE', 'EXPLAIN', 'WITH']

const getStatementKind = (sql: string, isSelect: boolean): StatementKind => {
  const normalizedSql = sql.trim().replace(/^\(+/, '').toUpperCase()

  if (normalizedSql.startsWith('EXPLAIN')) return 'explain'
  if (normalizedSql.startsWith('SHOW')) return 'show'
  if (normalizedSql.startsWith('DESC') || normalizedSql.startsWith('DESCRIBE')) return 'describe'
  if (DDL_PREFIXES.some((prefix) => normalizedSql.startsWith(prefix))) return 'ddl'
  if (MUTATION_PREFIXES.some((prefix) => normalizedSql.startsWith(prefix))) return 'mutation'
  if (SESSION_PREFIXES.some((prefix) => normalizedSql.startsWith(prefix))) return 'session'
  if (isSelect || ROW_RESULT_PREFIXES.some((prefix) => normalizedSql.startsWith(prefix))) return 'select'
  return 'other'
}

const getStatementCount = (statement: QueryStatementResult) => {
  const kind = getStatementKind(statement.sql, statement.isSelect)
  if (kind === 'select' || kind === 'show' || kind === 'describe' || kind === 'explain') return statement.rowCount
  if (kind === 'mutation') return statement.affectedRows
  return 0
}

const getStatementMetricLabel = (statement: QueryStatementResult) => {
  const kind = getStatementKind(statement.sql, statement.isSelect)
  if (kind === 'select' || kind === 'show' || kind === 'describe' || kind === 'explain') {
    return `返回 ${statement.rowCount} 行${statement.limited && statement.limitApplied ? `，仅显示前 ${statement.limitApplied} 行` : ''}`
  }
  if (kind === 'ddl') return '结构变更'
  if (kind === 'session') return statement.sql.trim().toUpperCase().startsWith('USE') ? '数据库已切换' : '会话变量已设置'
  if (kind === 'mutation') return `影响 ${statement.affectedRows} 行`
  return statement.affectedRows > 0 ? `影响 ${statement.affectedRows} 行` : '执行完成'
}

const getStatementStatusTag = (statement: QueryStatementResult): { type: 'success' | 'error' | 'warning'; label: string } => {
  if (!statement.success) return { type: 'error', label: '失败' }

  const kind = getStatementKind(statement.sql, statement.isSelect)
  if (kind === 'ddl') return { type: 'warning', label: 'DDL' }
  if (kind === 'mutation') return { type: 'success', label: 'DML' }
  if (kind === 'session') return { type: 'warning', label: 'SESSION' }
  if (kind === 'show') return { type: 'success', label: 'SHOW' }
  if (kind === 'describe') return { type: 'success', label: 'DESCRIBE' }
  if (kind === 'explain') return { type: 'warning', label: 'EXPLAIN' }
  if (kind === 'select') return { type: 'success', label: 'QUERY' }
  return { type: 'warning', label: 'SQL' }
}

// Explain 类型评级
const getTypeLevel = (type: string): { color: string; icon: React.ReactNode; label: string } => {
  const t = type?.toLowerCase() || ''
  if (t === 'system' || t === 'const' || t === 'eq_ref') return { color: 'var(--success)', icon: <CheckCircle2 size={14} strokeWidth={1.8} />, label: '优秀' }
  if (t === 'ref' || t === 'range' || t === 'index_merge') return { color: 'var(--accent)', icon: <CheckCircle2 size={14} strokeWidth={1.8} />, label: '良好' }
  if (t === 'index') return { color: 'var(--warning)', icon: <AlertTriangle size={14} strokeWidth={1.8} />, label: '一般' }
  return { color: 'var(--error)', icon: <XCircle size={14} strokeWidth={1.8} />, label: '较差' }
}

// Explain 卡片视图
const ExplainView: React.FC<{ rows: Record<string, unknown>[] }> = ({ rows }) => (
  <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
    {rows.map((row, i) => {
      const typeInfo = getTypeLevel(row.type as string)
      return (
        <div key={i} style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-light)',
          borderRadius: 14,
          padding: 16,
          boxShadow: 'var(--shadow-sm)',
          borderLeft: `4px solid ${typeInfo.color}`,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
            <span style={{
              background: 'var(--bg-inset)',
              padding: '2px 10px',
              borderRadius: 9999,
              fontSize: 12,
              fontWeight: 600,
            }}>
              #{String(row.id)}
            </span>
            <span style={{ fontWeight: 600, fontSize: 14, fontFamily: 'var(--font-mono)' }}>{String(row.table || '(无表)')}</span>
            <span style={{
              color: typeInfo.color,
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              marginLeft: 'auto',
              fontSize: 12,
              fontWeight: 500,
            }}>
              {typeInfo.icon} {typeInfo.label}
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '8px 24px', fontSize: 13 }}>
            <div><span style={{ color: 'var(--text-muted)' }}>访问类型：</span><Tag type={typeInfo.color === 'var(--success)' ? 'success' : typeInfo.color === 'var(--error)' ? 'error' : 'warning'}>{String(row.type || '-')}</Tag></div>
            <div><span style={{ color: 'var(--text-muted)' }}>查询类型：</span>{String(row.select_type || '-')}</div>
            <div><span style={{ color: 'var(--text-muted)' }}>使用索引：</span><span style={{ color: row.key ? 'var(--success)' : 'var(--error)', fontFamily: 'var(--font-mono)' }}>{String(row.key || '无')}</span></div>
            <div><span style={{ color: 'var(--text-muted)' }}>可用索引：</span>{String(row.possible_keys || '-')}</div>
            <div><span style={{ color: 'var(--text-muted)' }}>扫描行数：</span><span style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{typeof row.rows === 'number' ? row.rows.toLocaleString() : '-'}</span></div>
            <div><span style={{ color: 'var(--text-muted)' }}>过滤比例：</span>{row.filtered ? `${String(row.filtered)}%` : '-'}</div>
          </div>
          {row.Extra && (
            <div style={{ marginTop: 10, padding: '8px 12px', background: 'var(--bg-inset)', borderRadius: 10, fontSize: 12, color: 'var(--text-secondary)' }}>
              {String(row.Extra)}
            </div>
          )}
        </div>
      )
    })}
  </div>
)

function StatementError({ error }: { error: string }) {
  const info = describeError(error, '执行失败')
  return (
    <div style={{ fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
      <span style={{ color: 'var(--error)', fontWeight: 600 }}>{info.title}{info.errno ? ` (${info.errno})` : ''}</span>
      <span style={{ color: 'var(--text-secondary)' }}>：{info.title === '执行失败' ? info.hint : info.detail}</span>
    </div>
  )
}

const EMPTY_ROWS: Record<string, unknown>[] = []
const EMPTY_COLUMNS: QueryStatementResult['columns'] = []

export const ResultPanel: React.FC<Props> = ({ tabId }) => {
  const tabConnectionId = useTabStore((s) => (s.tabs.find((t) => t.id === tabId) as QueryTab | undefined)?.connectionId ?? null)
  const tabDatabase = useTabStore((s) => (s.tabs.find((t) => t.id === tabId) as QueryTab | undefined)?.database ?? '')
  const result = useTabStore((s) => (s.tabs.find((t) => t.id === tabId) as QueryTab | undefined)?.result)
  const error = useTabStore((s) => (s.tabs.find((t) => t.id === tabId) as QueryTab | undefined)?.error)
  const executing = useTabStore((s) => (s.tabs.find((t) => t.id === tabId) as QueryTab | undefined)?.isExecuting)
  const executionStartedAt = useTabStore((s) => (s.tabs.find((t) => t.id === tabId) as QueryTab | undefined)?.executionStartedAt ?? null)

  const [historyRows, setHistoryRows] = useState<QueryHistoryItem[]>([])
  const [historyPage, setHistoryPage] = useState(1)
  const [historyPageSize] = useState(20)
  const [historyHasMore, setHistoryHasMore] = useState(false)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [activeKey, setActiveKey] = useState('results')
  const [activeStatementIndex, setActiveStatementIndex] = useState(0)
  const [activeResultSetIndex, setActiveResultSetIndex] = useState(0)
  const [exportingFormat, setExportingFormat] = useState<string | null>(null)
  const [exportMessage, setExportMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const statementResults = useMemo<QueryStatementResult[]>(() => {
    if (result?.statementResults?.length) return result.statementResults
    if (!result) return []
    return [{
      index: 1,
      sql: result.sql,
      isSelect: result.isSelect,
      success: !error,
      columns: result.columns,
      rows: result.rows,
      affectedRows: result.affectedRows,
      insertId: result.insertId,
      executionTime: result.executionTime,
      rowCount: result.rowCount,
      error: error ?? null,
    }]
  }, [result, error])

  const selectedStatement = statementResults[activeStatementIndex] || statementResults[0] || null
  const selectedResultSet = selectedStatement?.resultSets?.[activeResultSetIndex]
  const displayedColumns = selectedResultSet?.columns || selectedStatement?.columns || EMPTY_COLUMNS
  const displayedRows = selectedResultSet?.rows || selectedStatement?.rows || EMPTY_ROWS
  const hasMultipleStatements = statementResults.length > 1

  const aggregates = useMemo(() => {
    let executionTime = 0
    let successCount = 0
    let failCount = 0
    let rowResults = 0
    let mutationAffectedRows = 0
    let ddlCount = 0
    let sessionCount = 0
    let limitedCount = 0
    for (const item of statementResults) {
      executionTime += item.executionTime
      if (item.success) successCount += 1
      else failCount += 1
      if (item.limited) limitedCount += 1
      const kind = getStatementKind(item.sql, item.isSelect)
      if (kind === 'select' || kind === 'show' || kind === 'describe' || kind === 'explain') {
        rowResults += item.rowCount
      } else if (kind === 'mutation') {
        mutationAffectedRows += item.affectedRows
      } else if (kind === 'ddl') {
        ddlCount += 1
      } else if (kind === 'session') {
        sessionCount += 1
      }
    }
    return { executionTime, successCount, failCount, rowResults, mutationAffectedRows, ddlCount, sessionCount, limitedCount }
  }, [statementResults])

  const aggregateExecutionTime = aggregates.executionTime
  const aggregateSuccessCount = aggregates.successCount
  const aggregateFailCount = aggregates.failCount
  const aggregateRowResults = aggregates.rowResults
  const aggregateMutationAffectedRows = aggregates.mutationAffectedRows
  const aggregateDdlCount = aggregates.ddlCount
  const aggregateSessionCount = aggregates.sessionCount
  const limitedStatementCount = aggregates.limitedCount
  const selectedStatementKind = selectedStatement ? getStatementKind(selectedStatement.sql, selectedStatement.isSelect) : 'other'
  const selectedStatementStatus = selectedStatement ? getStatementStatusTag(selectedStatement) : null

  useEffect(() => {
    setActiveStatementIndex(0)
    setActiveResultSetIndex(0)
    setActiveKey((result?.failCount ?? 0) > 0 ? 'messages' : 'results')
  }, [result?.sql, result?.executionTime, result?.statementResults?.length])

  useEffect(() => {
    setHistoryPage(1)
  }, [tabConnectionId])

  useEffect(() => {
    if (activeKey !== 'history' || !tabConnectionId) return

    let cancelled = false
    const offset = (historyPage - 1) * historyPageSize
    const start = performance.now()
    setHistoryLoading(true)

    api.store.getHistory(tabConnectionId, historyPageSize, offset)
      .then((rows) => {
        if (cancelled) return
        const data = Array.isArray(rows) ? rows : []
        setHistoryRows(data)
        setHistoryHasMore(data.length >= historyPageSize)
        reportPerfMetric({
          name: 'result_panel.history_fetch_ms',
          value: Number((performance.now() - start).toFixed(2)),
          tags: {
            page: 'query_editor',
            tab: 'history',
            pageNo: historyPage,
            pageSize: historyPageSize,
            rows: data.length,
          },
          ts: Date.now(),
        })
      })
      .catch(() => {
        if (cancelled) return
        setHistoryRows([])
        setHistoryHasMore(false)
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [activeKey, tabConnectionId, historyPage, historyPageSize])

  useEffect(() => {
    setActiveResultSetIndex(0)
  }, [activeStatementIndex])

  const resultColumns = useMemo(() => displayedColumns.map((col) => ({
    key: col.name,
    title: <span className="result-col-title">{col.name}{mysqlTypeName(col.type) && <span className="result-col-type">{mysqlTypeName(col.type)}</span>}</span>,
    dataIndex: col.name,
    width: 150,
    ellipsis: true,
    render: (v: unknown) => {
      if (v === null || v === undefined) return <span style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>NULL</span>
      if (typeof v === 'bigint') return v.toString()
      if (v instanceof Date) return v.toISOString()
      if (typeof v === 'object') {
        try { return JSON.stringify(v) } catch { return String(v) }
      }
      return String(v)
    },
  })), [displayedColumns])

  const normalizedRows = useMemo(() => {
    return displayedRows.map((r, i) => ({ ...r, _key: i }))
  }, [displayedRows])

  useEffect(() => {
    if (activeKey !== 'results' || !selectedStatement) return
    const start = performance.now()
    requestAnimationFrame(() => {
      reportPerfMetric({
        name: 'result_panel.render_cost_ms',
        value: Number((performance.now() - start).toFixed(2)),
        tags: {
          page: 'query_editor',
          tab: 'results',
          rows: normalizedRows.length,
          isSelect: selectedStatement.isSelect,
        },
        ts: Date.now(),
      })
    })
  }, [activeKey, selectedStatement, normalizedRows.length])

  const handleExport = async (format: string) => {
    if (!selectedStatement || !tabConnectionId || exportingFormat) return
    setExportingFormat(format)
    setExportMessage(null)
    try {
      const filePath = await api.importExport.exportData(tabConnectionId, tabDatabase, selectedStatement.sql, '', format)
      if (filePath) {
        setExportMessage({ type: 'success', text: `导出完成: ${filePath}` })
      }
    } catch (e: any) {
      setExportMessage({ type: 'error', text: e?.message || '导出失败' })
    } finally {
      setExportingFormat(null)
    }
  }

  const isExplain = selectedStatementKind === 'explain'
  const resultCount = hasMultipleStatements
    ? aggregateRowResults + aggregateMutationAffectedRows
    : (selectedStatement ? getStatementCount(selectedStatement) : 0)

  const historyPaginationTotal = historyHasMore
    ? historyPage * historyPageSize + 1
    : (historyPage - 1) * historyPageSize + historyRows.length

  const multiStatementSummary = hasMultipleStatements ? (
    <div style={{
      padding: '10px 12px',
      borderBottom: '1px solid var(--border)',
      background: 'var(--bg-hover)',
      display: 'flex',
      flexWrap: 'wrap',
      gap: 12,
      fontSize: 12,
      color: 'var(--text-secondary)',
    }}>
      <span>共执行 {statementResults.length} 条语句</span>
      <span>成功 {aggregateSuccessCount} 条</span>
      <span>失败 {aggregateFailCount} 条</span>
      <span>总影响行数 {aggregateMutationAffectedRows}</span>
      {aggregateDdlCount > 0 && <span>结构变更 {aggregateDdlCount} 条</span>}
      {aggregateSessionCount > 0 && <span>会话操作 {aggregateSessionCount} 条</span>}
      {limitedStatementCount > 0 && <span>已限流 {limitedStatementCount} 条</span>}
      <span>总返回行数 {aggregateRowResults}</span>
      <span>总耗时 {aggregateExecutionTime}ms</span>
    </div>
  ) : null

  const tabItems = [
    {
      key: 'results',
      label: `结果${result ? ` (${resultCount})` : ''}`,
      children: executing ? (
        <ResultRunningView startedAt={executionStartedAt} />
      ) : selectedStatement ? (
        isExplain ? (
          <div style={{ height: '100%', overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            {multiStatementSummary}
            {statementResults.length > 1 && (
              <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>当前语句</span>
                <select
                  value={selectedStatement.index}
                  onChange={(e) => setActiveStatementIndex(Math.max(0, statementResults.findIndex((item) => item.index === Number(e.target.value))))}
                  style={{ minWidth: 220, padding: '4px 12px', background: 'var(--bg-inset)', color: 'var(--text-primary)', border: '1px solid transparent', borderRadius: 9999 }}
                >
                  {statementResults.map((item) => (
                    <option key={item.index} value={item.index}>
                      {`#${item.index} ${item.success ? 'OK' : 'ERR'} ${item.sql.replace(/\s+/g, ' ').slice(0, 80)}`}
                    </option>
                  ))}
                </select>
                {selectedStatement.success ? <Tag type="success">成功</Tag> : <Tag type="error">失败</Tag>}
                {selectedStatementStatus && <Tag type={selectedStatementStatus.type}>{selectedStatementStatus.label}</Tag>}
              </div>
            )}
            <ExplainView rows={selectedStatement.rows} />
          </div>
        ) : selectedStatement.isSelect ? (
          <div style={{ height: '100%', overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            {multiStatementSummary}
            {statementResults.length > 1 && (
              <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>当前语句</span>
                <select
                  value={selectedStatement.index}
                  onChange={(e) => setActiveStatementIndex(Math.max(0, statementResults.findIndex((item) => item.index === Number(e.target.value))))}
                  style={{ minWidth: 220, padding: '4px 12px', background: 'var(--bg-inset)', color: 'var(--text-primary)', border: '1px solid transparent', borderRadius: 9999 }}
                >
                  {statementResults.map((item) => (
                    <option key={item.index} value={item.index}>
                      {`#${item.index} ${item.success ? 'OK' : 'ERR'} ${item.sql.replace(/\s+/g, ' ').slice(0, 80)}`}
                    </option>
                  ))}
                </select>
                {selectedStatement.success ? <Tag type="success">成功</Tag> : <Tag type="error">失败</Tag>}
                {selectedStatementStatus && <Tag type={selectedStatementStatus.type}>{selectedStatementStatus.label}</Tag>}
              </div>
            )}
            {selectedStatement.limited && (
              <div style={{
                margin: '8px 12px 0',
                padding: '8px 12px',
                border: '1px solid color-mix(in srgb, var(--warning) 35%, transparent)',
                borderRadius: 11,
                background: 'var(--warning-bg)',
                color: 'var(--text-secondary)',
                fontSize: 12,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}>
                <AlertTriangle size={14} strokeWidth={1.8} style={{ color: 'var(--warning)', flexShrink: 0 }} />
                <span>未写 LIMIT，已自动限制为前 {selectedStatement.limitApplied || selectedStatement.rowCount} 行。需要全量结果时请在 SQL 中显式指定 LIMIT。</span>
              </div>
            )}
            {(selectedStatement.resultSets?.length || 0) > 1 && (
              <div style={{ padding: '8px 12px 0', display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>结果集</span>
                <select
                  value={activeResultSetIndex}
                  onChange={(e) => setActiveResultSetIndex(Number(e.target.value))}
                  style={{ minWidth: 150, padding: '4px 12px', background: 'var(--bg-inset)', color: 'var(--text-primary)', border: '1px solid transparent', borderRadius: 9999 }}
                >
                  {selectedStatement.resultSets?.map((item, index) => (
                    <option key={index} value={index}>#{index + 1} ({item.rowCount} 行)</option>
                  ))}
                </select>
              </div>
            )}
            <div style={{ flex: 1, minHeight: 0, padding: selectedStatement.limited ? '8px 12px 0' : '0 12px' }}>
              <Table
                columns={resultColumns}
                dataSource={normalizedRows}
                rowKey="_key"
                size="small"
                scroll={{ x: 'max-content', y: '100%' }}
                virtual={{
                  enabled: normalizedRows.length >= RESULT_VIRTUAL_THRESHOLD,
                  rowHeight: 34,
                  overscan: 8,
                  threshold: RESULT_VIRTUAL_THRESHOLD,
                }}
              />
            </div>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '7px 14px',
              borderTop: '1px solid var(--border-light)',
              background: 'var(--bg-base)',
            }}>
              <span style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '2px 10px',
                borderRadius: 9999,
                background: selectedStatement.success ? 'var(--success-bg)' : 'var(--error-bg)',
                color: selectedStatement.success ? 'var(--success)' : 'var(--error)',
                fontSize: 11.5,
                fontWeight: 500,
              }}>
                {selectedStatement.success ? <CheckCircle2 size={12} strokeWidth={2} /> : <XCircle size={12} strokeWidth={2} />}
                {selectedStatement.success ? `执行成功 · ${selectedStatement.executionTime} ms` : '执行失败'}
              </span>
              <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                {getStatementMetricLabel(selectedStatement)}
              </span>
              {exportMessage && (
                <span
                  style={{
                    color: exportMessage.type === 'success' ? 'var(--success)' : 'var(--error)',
                    fontSize: 12,
                    maxWidth: 420,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={exportMessage.text}
                >
                  {exportMessage.text}
                </span>
              )}
              <div style={{ marginLeft: 'auto' }}>
                <Dropdown
                  items={[
                    { key: 'csv', label: 'CSV', disabled: Boolean(exportingFormat) },
                    { key: 'json', label: 'JSON', disabled: Boolean(exportingFormat) },
                    { key: 'sql', label: 'SQL INSERT', disabled: Boolean(exportingFormat) },
                  ]}
                  onSelect={handleExport}
                  trigger={['click']}
                >
                  <Button size="small" variant="default" loading={Boolean(exportingFormat)} disabled={Boolean(exportingFormat)}>
                    {!exportingFormat && <Download size={12.5} strokeWidth={1.75} />} {exportingFormat ? '导出中...' : '导出'}
                  </Button>
                </Dropdown>
              </div>
            </div>
          </div>
        ) : (
          <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 40 }}>
            <div style={{ textAlign: 'center', maxWidth: 400 }}>
              {hasMultipleStatements && (
                <div style={{
                  marginBottom: 16,
                  padding: '12px 16px',
                  border: '1px solid var(--border-light)',
                  borderRadius: 14,
                  background: 'var(--bg-inset)',
                  fontSize: 13,
                  color: 'var(--text-secondary)',
                }}>
                  <div>共执行 {statementResults.length} 条语句</div>
                  <div>成功 {aggregateSuccessCount} 条，失败 {aggregateFailCount} 条</div>
                  <div>总影响行数 {aggregateMutationAffectedRows}{aggregateDdlCount > 0 ? ` | 结构变更 ${aggregateDdlCount} 条` : ''}{aggregateSessionCount > 0 ? ` | 会话操作 ${aggregateSessionCount} 条` : ''} | 总返回行数 {aggregateRowResults} | 总耗时 {aggregateExecutionTime}ms</div>
                </div>
              )}
              <div style={{ fontSize: 48, color: selectedStatement.success ? 'var(--accent)' : 'var(--error)', marginBottom: 16 }}>
                {selectedStatement.success ? '✓' : '!'}
              </div>
              <h3 style={{ marginBottom: 8, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                <span>{selectedStatement.success ? '执行成功' : '执行失败'}</span>
                {selectedStatementStatus && <Tag type={selectedStatementStatus.type}>{selectedStatementStatus.label}</Tag>}
              </h3>
              <div style={{ color: 'var(--text-secondary)', marginBottom: 24, fontSize: 14 }}>
                <div>{getStatementMetricLabel(selectedStatement)}</div>
                {selectedStatementKind === 'mutation' && selectedStatement.insertId > 0 && <div>插入ID: {selectedStatement.insertId}</div>}
                <div>执行时间: {selectedStatement.executionTime}ms</div>
                {selectedStatement.error && <div style={{ marginTop: 12, textAlign: 'left' }}><ErrorNotice error={selectedStatement.error} fallbackTitle="执行失败" /></div>}
              </div>
              <div style={{ color: 'var(--text-muted)', fontSize: 12, lineHeight: 1.5 }}>
                {statementResults.length > 1 && (
                  <div style={{ marginBottom: 8 }}>
                    <select
                      value={selectedStatement.index}
                      onChange={(e) => setActiveStatementIndex(Math.max(0, statementResults.findIndex((item) => item.index === Number(e.target.value))))}
                      style={{ minWidth: 220, padding: '4px 12px', background: 'var(--bg-inset)', color: 'var(--text-primary)', border: '1px solid transparent', borderRadius: 9999 }}
                    >
                      {statementResults.map((item) => (
                        <option key={item.index} value={item.index}>
                          {`#${item.index} ${item.success ? 'OK' : 'ERR'} ${item.sql.replace(/\s+/g, ' ').slice(0, 80)}`}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div>SQL: {selectedStatement.sql.length > 100 ? selectedStatement.sql.substring(0, 100) + '...' : selectedStatement.sql}</div>
              </div>
            </div>
          </div>
        )
      ) : error ? (
        <div style={{ padding: 16, maxWidth: 720 }}>
          <ErrorNotice error={error} fallbackTitle="执行失败" />
        </div>
      ) : (
        <Empty description="无结果" />
      ),
    },
    {
      key: 'messages',
      label: '消息',
      children: (
        <div style={{ padding: 12 }}>
          {error && <ErrorNotice error={error} fallbackTitle="执行失败" style={{ marginBottom: 12 }} />}
          {statementResults.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {statementResults.map((item, idx) => (
                <div
                  key={item.index}
                  onClick={() => {
                    setActiveStatementIndex(idx)
                    setActiveKey('results')
                  }}
                  style={{
                    padding: 12,
                    border: '1px solid var(--border-light)',
                    borderRadius: 12,
                    cursor: 'pointer',
                    background: idx === activeStatementIndex ? 'var(--accent-bg)' : 'var(--bg-surface)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                    <Tag type={getStatementStatusTag(item).type}>{getStatementStatusTag(item).label}</Tag>
                    <Tag type={item.success ? 'success' : 'error'}>{item.success ? 'OK' : 'ERR'}</Tag>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>#{item.index}</span>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {getStatementMetricLabel(item)} | {item.executionTime}ms
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-primary)', marginBottom: item.error ? 6 : 0, wordBreak: 'break-word' }}>
                    {item.sql}
                  </div>
                  {item.error && <StatementError error={item.error} />}
                </div>
              ))}
            </div>
          ) : (
            !error && !result
              ? <span style={{ color: 'var(--text-muted)' }}>暂无消息</span>
              : !error && result
                ? <span style={{ color: 'var(--text-muted)' }}>执行完成，但没有返回可显示的语句结果。</span>
                : null
          )}
        </div>
      ),
    },
    {
      key: 'history',
      label: '历史',
      children: (
        <Table
          columns={[
            { key: 'sqlText', title: 'SQL', dataIndex: 'sqlText', ellipsis: true, width: 300 },
            { key: 'isSuccess', title: '状态', dataIndex: 'isSuccess', width: 60, render: (v: boolean) => v ? <Tag type="success">OK</Tag> : <Tag type="error">ERR</Tag> },
            { key: 'executionTimeMs', title: '耗时', dataIndex: 'executionTimeMs', width: 80, render: (v: number) => `${v}ms` },
            { key: 'rowCount', title: '行数', dataIndex: 'rowCount', width: 60 },
            { key: 'createdAt', title: '时间', dataIndex: 'createdAt', width: 160 },
          ]}
          dataSource={historyRows}
          rowKey="id"
          size="small"
          loading={historyLoading}
          virtual={{
            enabled: historyRows.length >= HISTORY_VIRTUAL_THRESHOLD,
            rowHeight: 34,
            overscan: 6,
            threshold: HISTORY_VIRTUAL_THRESHOLD,
          }}
          pagination={{
            page: historyPage,
            pageSize: historyPageSize,
            total: historyPaginationTotal,
            onChange: (nextPage) => setHistoryPage(nextPage),
          }}
        />
      ),
    },
  ]

  return (
    <div style={{ height: '100%', overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <Tabs items={tabItems} activeKey={activeKey} onChange={setActiveKey} style={{ height: '100%' }} />
    </div>
  )
}
