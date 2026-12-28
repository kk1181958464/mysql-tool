import React, { useRef, useEffect, useState, useCallback } from 'react'
import { Table, Button, Card, Row, Col, Statistic, Switch, Input, Tabs, Space, Modal } from '../../components/ui'
import { RefreshCw, OctagonX } from 'lucide-react'
import { useConnectionStore } from '../../stores/connection.store'
import { useAppStore } from '../../stores/app.store'
import { api } from '../../utils/ipc'
import { ErrorNotice } from '../../components/ErrorNotice'
import { getErrorMessage } from '../../utils/error-info'

interface ProcessItem {
  Id: number; User: string; Host: string; db: string | null
  Command: string; Time: number; State: string; Info: string | null
}

interface Props {
  active?: boolean
}

const toNameValueList = (value: unknown): { name: string; value: string }[] => {
  if (Array.isArray(value)) return value.map((r: any) => ({ name: String(r.Variable_name), value: String(r.Value ?? '') }))
  if (value && typeof value === 'object') return Object.entries(value as Record<string, unknown>).map(([name, v]) => ({ name, value: String(v ?? '') }))
  return []
}

const ServerMonitor: React.FC<Props> = ({ active = true }) => {
  const [processes, setProcesses] = useState<ProcessItem[]>([])
  const [variables, setVariables] = useState<{ name: string; value: string }[]>([])
  const [status, setStatus] = useState<{ name: string; value: string }[]>([])
  const [innodbStatus, setInnodbStatus] = useState('')
  const [metrics, setMetrics] = useState({ connections: 0, queriesPerSec: 0, threads: 0, bufferPool: '' })
  const [autoRefresh, setAutoRefresh] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [varSearch, setVarSearch] = useState('')
  const [statusSearch, setStatusSearch] = useState('')
  const [killConfirmId, setKillConfirmId] = useState<number | null>(null)
  const [killing, setKilling] = useState(false)
  const [activeKey, setActiveKey] = useState('process')
  const connId = useConnectionStore((s) => s.activeConnectionId)
  const db = useAppStore((s) => s.selectedDatabase)

  const requestIdRef = useRef(0)
  const load = useCallback(async () => {
    if (!active || !connId) return
    const reqId = ++requestIdRef.current
    setLoading(true)
    setLoadError(null)
    try {
      const [procRes, varRes, statRes, innoRes] = await Promise.all([
        api.perf.processList(connId), api.perf.variables(connId), api.perf.status(connId), api.perf.innodbStatus(connId),
      ])
      if (requestIdRef.current !== reqId) return
      setProcesses(Array.isArray(procRes) ? procRes : [])
      const vars = toNameValueList(varRes)
      setVariables(vars)
      const stats = toNameValueList(statRes)
      setStatus(stats)
      setInnodbStatus(typeof innoRes === 'string' ? innoRes : String((innoRes as any)?.Status ?? ''))
      const findStat = (n: string) => stats.find((s: any) => s.name === n)?.value ?? '0'
      setMetrics({
        connections: parseInt(findStat('Threads_connected')),
        queriesPerSec: parseInt(findStat('Queries')),
        threads: parseInt(findStat('Threads_running')),
        bufferPool: `${(parseInt(findStat('Innodb_buffer_pool_pages_data')) / Math.max(1, parseInt(findStat('Innodb_buffer_pool_pages_total'))) * 100).toFixed(1)}%`,
      })
    } catch (e) {
      if (requestIdRef.current === reqId) setLoadError(getErrorMessage(e, '加载失败'))
    } finally {
      if (requestIdRef.current === reqId) setLoading(false)
    }
  }, [active, connId])

  useEffect(() => {
    if (!active) return
    load()
  }, [active, load])
  useEffect(() => {
    if (!active || !autoRefresh) return
    const t = setInterval(load, 5000)
    return () => clearInterval(t)
  }, [active, autoRefresh, load])

  const killProcess = (id: number) => setKillConfirmId(id)

  const processColumns = [
    { key: 'Id', title: 'Id', dataIndex: 'Id', width: 70 },
    { key: 'User', title: 'User', dataIndex: 'User', width: 100 },
    { key: 'Host', title: 'Host', dataIndex: 'Host', width: 150, ellipsis: true },
    { key: 'db', title: 'db', dataIndex: 'db', width: 100 },
    { key: 'Command', title: 'Command', dataIndex: 'Command', width: 100 },
    { key: 'Time', title: 'Time', dataIndex: 'Time', width: 80 },
    { key: 'State', title: 'State', dataIndex: 'State', width: 150, ellipsis: true },
    { key: 'Info', title: 'Info', dataIndex: 'Info', ellipsis: true },
    { key: 'action', title: '操作', width: 80, render: (_: any, r: ProcessItem) => <Button size="small" variant="text" className="danger-text-btn" onClick={() => killProcess(r.Id)}><OctagonX size={13} strokeWidth={1.8} /> Kill</Button> },
  ]

  const varColumns = [
    { key: 'name', title: '变量名', dataIndex: 'name', width: 300 },
    { key: 'value', title: '值', dataIndex: 'value', ellipsis: true },
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {loadError && <ErrorNotice error={loadError} fallbackTitle="加载失败" onRetry={load} onClose={() => setLoadError(null)} style={{ marginBottom: 12 }} />}
      <Row gutter={16}>
        <Col span={6}><Card size="small"><Statistic title="连接数" value={metrics.connections} /></Card></Col>
        <Col span={6}><Card size="small"><Statistic title="Queries" value={metrics.queriesPerSec} /></Card></Col>
        <Col span={6}><Card size="small"><Statistic title="活跃线程" value={metrics.threads} /></Card></Col>
        <Col span={6}><Card size="small"><Statistic title="Buffer Pool" value={metrics.bufferPool} /></Card></Col>
      </Row>
      <Space>
        <Switch checked={autoRefresh} onChange={setAutoRefresh} /> <span>自动刷新</span>
        <Button onClick={load} disabled={loading || !active}><RefreshCw size={13} strokeWidth={1.75} /> {loading ? '加载中...' : '刷新'}</Button>
      </Space>
      <Tabs
        activeKey={activeKey}
        onChange={setActiveKey}
        items={[
          {
            key: 'process',
            label: '进程列表',
            children: activeKey === 'process'
              ? <Table dataSource={processes} columns={processColumns} rowKey="Id" size="small" scroll={{ y: 400, x: 'max-content' }} />
              : null,
          },
          {
            key: 'variables',
            label: '服务器变量',
            children: activeKey === 'variables'
              ? (
                <>
                  <Input placeholder="搜索变量..." value={varSearch} onChange={(e) => setVarSearch(e.target.value)} style={{ width: 300, marginBottom: 8 }} />
                  <Table dataSource={variables.filter((v) => !varSearch || v.name.toLowerCase().includes(varSearch.toLowerCase()))} columns={varColumns} rowKey="name" size="small" />
                </>
              )
              : null,
          },
          {
            key: 'status',
            label: '全局状态',
            children: activeKey === 'status'
              ? (
                <>
                  <Input placeholder="搜索状态..." value={statusSearch} onChange={(e) => setStatusSearch(e.target.value)} style={{ width: 300, marginBottom: 8 }} />
                  <Table dataSource={status.filter((v) => !statusSearch || v.name.toLowerCase().includes(statusSearch.toLowerCase()))} columns={varColumns} rowKey="name" size="small" />
                </>
              )
              : null,
          },
          {
            key: 'innodb',
            label: 'InnoDB 状态',
            children: activeKey === 'innodb'
              ? <pre style={{ maxHeight: 500, overflow: 'auto', background: 'var(--bg-editor)', border: '1px solid var(--border-light)', padding: 14, borderRadius: 12, fontSize: 12, fontFamily: 'var(--font-mono)' }}>{innodbStatus || '无数据'}</pre>
              : null,
          },
        ]}
      />

      <Modal
        open={killConfirmId !== null}
        title="终止进程"
        width={400}
        onClose={() => {
          if (!killing) setKillConfirmId(null)
        }}
        footer={
          <>
            <Button variant="default" disabled={killing} onClick={() => setKillConfirmId(null)}>取消</Button>
            <Button
              variant="primary"
              disabled={killing}
              style={{ background: 'var(--error)' }}
              onClick={async () => {
                if (killConfirmId === null || !connId) return
                setKilling(true)
                try {
                  await api.query.execute(connId, `KILL ${killConfirmId}`, db ?? '')
                  setKillConfirmId(null)
                  await load()
                } finally {
                  setKilling(false)
                }
              }}
            >
              {killing ? '终止中...' : '确认终止'}
            </Button>
          </>
        }
      >
        <p>确定要终止进程 <strong style={{ color: 'var(--error)' }}>{killConfirmId ?? '-'}</strong> 吗？</p>
      </Modal>
    </div>
  )
}

export default ServerMonitor
