import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { Table, Button, Modal, Space, Switch, Input, Tag } from '../../components/ui'
import { RefreshCw, Copy } from 'lucide-react'
import type { QueryHistoryItem } from '../../../../shared/types/query'
import { useConnectionStore } from '../../stores/connection.store'
import { useTabStore } from '../../stores/tab.store'
import { useAppStore } from '../../stores/app.store'
import { api } from '../../utils/ipc'
import { reportPerfMetric } from '../../utils/perf'

const PAGE_SIZE = 20
const VIRTUAL_THRESHOLD = 12

interface Props {
  active?: boolean
}

const QueryHistory: React.FC<Props> = ({ active = true }) => {
  const [history, setHistory] = useState<QueryHistoryItem[]>([])
  const [loading, setLoading] = useState(false)
  const [autoRefresh, setAutoRefresh] = useState(false)
  const [selectedSql, setSelectedSql] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [paginationTotal, setPaginationTotal] = useState(PAGE_SIZE)
  const [filters, setFilters] = useState({ slowOnly: false, failedOnly: false, search: '' })
  const activeConnectionId = useConnectionStore((s) => s.activeConnectionId)
  const requestIdRef = useRef(0)

  const loadHistory = useCallback(async (targetPage: number, trigger: 'manual' | 'auto' | 'page' = 'manual') => {
    if (!active || !activeConnectionId) return
    const reqId = ++requestIdRef.current
    const start = performance.now()
    setLoading(true)
    try {
      const offset = (targetPage - 1) * PAGE_SIZE
      const data = await api.store.getHistory(activeConnectionId, PAGE_SIZE, offset)
      if (requestIdRef.current !== reqId) return
      const pageData = Array.isArray(data) ? data : []
      setHistory(pageData)
      setPaginationTotal(pageData.length < PAGE_SIZE ? offset + pageData.length : offset + PAGE_SIZE + 1)
      reportPerfMetric({
        name: 'query_history.refresh_ms',
        value: Number((performance.now() - start).toFixed(2)),
        tags: {
          page: 'query_history',
          trigger,
          pageNo: targetPage,
          rows: pageData.length,
        },
        ts: Date.now(),
      })
    } catch {
      // ignore
    } finally {
      if (requestIdRef.current === reqId) setLoading(false)
    }
  }, [active, activeConnectionId])

  useEffect(() => {
    setPage(1)
  }, [activeConnectionId])

  useEffect(() => {
    if (!active) return
    loadHistory(page, 'page')
  }, [active, loadHistory, page])

  useEffect(() => {
    if (!active || !autoRefresh) return
    const timer = setInterval(() => loadHistory(page, 'auto'), 5000)
    return () => clearInterval(timer)
  }, [active, autoRefresh, loadHistory, page])

  const filtered = useMemo(() => {
    const keyword = filters.search.trim().toLowerCase()
    return history.filter((h) => {
      if (filters.slowOnly && !h.isSlow) return false
      if (filters.failedOnly && h.isSuccess) return false
      if (keyword && !h.sqlText.toLowerCase().includes(keyword)) return false
      return true
    })
  }, [history, filters])

  const openInEditor = (sql: string) => {
    const selectedDatabase = useAppStore.getState().selectedDatabase
    useTabStore.getState().addQueryTab(activeConnectionId ?? undefined, selectedDatabase ?? undefined, sql)
    setSelectedSql(null)
  }

  const columns = [
    { key: 'sqlText', title: 'SQL', dataIndex: 'sqlText', ellipsis: true, render: (v: string) => <a onClick={() => setSelectedSql(v)} style={{ fontFamily: 'monospace', fontSize: 12 }}>{v.length > 100 ? v.slice(0, 100) + '...' : v}</a> },
    { key: 'databaseName', title: '数据库', dataIndex: 'databaseName', width: 120 },
    { key: 'executionTimeMs', title: '耗时', dataIndex: 'executionTimeMs', width: 100, render: (v: number) => <Tag type={v > 5000 ? 'error' : v > 1000 ? 'warning' : 'default'}>{v}ms</Tag> },
    { key: 'rowCount', title: '行数', dataIndex: 'rowCount', width: 80 },
    { key: 'isSuccess', title: '状态', dataIndex: 'isSuccess', width: 80, render: (v: boolean) => <Tag type={v ? 'success' : 'error'}>{v ? '成功' : '失败'}</Tag> },
    { key: 'createdAt', title: '时间', dataIndex: 'createdAt', width: 170 },
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Space>
        <Input placeholder="搜索 SQL..." value={filters.search} onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))} style={{ width: 240 }} />
        <Switch checked={filters.slowOnly} onChange={(v) => setFilters((f) => ({ ...f, slowOnly: v }))} /> <span>慢查询</span>
        <Switch checked={filters.failedOnly} onChange={(v) => setFilters((f) => ({ ...f, failedOnly: v }))} /> <span>仅失败</span>
        <Switch checked={autoRefresh} onChange={setAutoRefresh} /> <span>自动刷新</span>
        <Button onClick={() => loadHistory(page, 'manual')} disabled={!active}><RefreshCw size={13} strokeWidth={1.75} /> 刷新</Button>
      </Space>

      <Table
        dataSource={filtered}
        columns={columns}
        rowKey="id"
        loading={loading}
        size="small"
        virtual={{
          enabled: filtered.length >= VIRTUAL_THRESHOLD,
          rowHeight: 34,
          overscan: 6,
          threshold: VIRTUAL_THRESHOLD,
        }}
        pagination={{
          page,
          pageSize: PAGE_SIZE,
          total: paginationTotal,
          onChange: (nextPage) => setPage(nextPage),
        }}
      />

      <Modal title="SQL 详情" open={!!selectedSql} onClose={() => setSelectedSql(null)} width={700}
        footer={<Space><Button onClick={() => { window.api.clipboard.writeText(selectedSql ?? '') }}><Copy size={13} strokeWidth={1.75} /> 复制</Button><Button type="primary" onClick={() => selectedSql && openInEditor(selectedSql)}>在编辑器中打开</Button></Space>}>
        <pre style={{ maxHeight: 400, overflow: 'auto', background: 'var(--bg-editor)', border: '1px solid var(--border-light)', padding: 14, borderRadius: 12, fontSize: 12.5, fontFamily: 'var(--font-mono)' }}>{selectedSql}</pre>
      </Modal>
    </div>
  )
}

export default QueryHistory
