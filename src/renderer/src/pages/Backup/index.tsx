import React, { useEffect, useState, useCallback } from 'react'
import { Card, Table, Button, Tag, Space, Empty } from '../../components/ui'
import { Plus, History, RotateCcw } from 'lucide-react'
import type { BackupRecord } from '../../../../shared/types/table-design'
import { useConnectionStore } from '../../stores/connection.store'
import { api } from '../../utils/ipc'
import BackupWizard from './BackupWizard'
import RestoreWizard from './RestoreWizard'
import BackupSchedule from './BackupSchedule'
import { ErrorNotice } from '../../components/ErrorNotice'
import { getErrorMessage } from '../../utils/error-info'

const formatBytes = (bytes: number): string => {
  if (bytes === 0) return '0 B'
  const k = 1024, sizes = ['B', 'KB', 'MB', 'GB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`
}

const BACKUP_TYPE_LABEL: Record<string, string> = { full: '完整', structure: '仅结构', data: '仅数据' }
const BACKUP_STATUS_LABEL: Record<string, string> = { completed: '已完成', running: '进行中', failed: '失败' }

function formatTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const Backup: React.FC = () => {
  const [view, setView] = useState<'main' | 'backup' | 'restore' | 'schedule'>('main')
  const [records, setRecords] = useState<BackupRecord[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const connId = useConnectionStore((s) => s.activeConnectionId)

  const load = useCallback(async () => {
    if (!connId) return
    setLoading(true)
    setLoadError(null)
    try {
      const res = await api.backup.list(connId)
      setRecords(Array.isArray(res) ? res : [])
    } catch (e) { setLoadError(getErrorMessage(e, '加载失败')) } finally { setLoading(false) }
  }, [connId])

  useEffect(() => { load() }, [load])

  if (view === 'backup') return <BackupWizard onBack={() => { setView('main'); load() }} />
  if (view === 'restore') return <RestoreWizard onBack={() => { setView('main'); load() }} records={records} />
  if (view === 'schedule') return <BackupSchedule onBack={() => setView('main')} />

  const columns = [
    { title: '数据库', dataIndex: 'databaseName', key: 'databaseName', width: 150 },
    { title: '类型', dataIndex: 'backupType', key: 'backupType', width: 100, render: (v: string) => <Tag>{BACKUP_TYPE_LABEL[v] ?? v}</Tag> },
    { title: '文件', dataIndex: 'filePath', key: 'filePath', ellipsis: true },
    { title: '大小', dataIndex: 'fileSize', key: 'fileSize', width: 100, render: (v: number) => formatBytes(v) },
    { title: '状态', dataIndex: 'status', key: 'status', width: 80, render: (v: string) => <Tag type={v === 'completed' ? 'success' : v === 'running' ? 'primary' : 'error'}>{BACKUP_STATUS_LABEL[v] ?? v}</Tag> },
    { title: '时间', dataIndex: 'createdAt', key: 'createdAt', width: 170, render: (v: string) => formatTime(v) },
    { title: '操作', key: 'action', width: 120, render: (_: any, r: BackupRecord) => (
      <Space><Button size="small" icon={<RotateCcw size={12.5} strokeWidth={1.75} />} onClick={() => setView('restore')}>恢复</Button></Space>
    )},
  ]

  return (
    <div style={{ padding: 16, height: '100%', overflow: 'auto' }}>
      {loadError && <ErrorNotice error={loadError} fallbackTitle="加载失败" onRetry={load} onClose={() => setLoadError(null)} style={{ marginBottom: 12 }} />}
      <Space style={{ marginBottom: 16 }}>
        <Button type="primary" icon={<Plus size={13.5} strokeWidth={2} />} onClick={() => setView('backup')}>创建备份</Button>
        <Button icon={<RotateCcw size={13} strokeWidth={1.75} />} onClick={() => setView('restore')}>恢复</Button>
        <Button icon={<History size={13} strokeWidth={1.75} />} onClick={() => setView('schedule')}>定时备份</Button>
      </Space>

      <Card title={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><History size={14} strokeWidth={1.75} /> 备份历史</span>} size="small">
        {records.length > 0 ? (
          <Table dataSource={records} columns={columns} rowKey="id" size="small" loading={loading} />
        ) : (
          <Empty description="暂无备份记录" />
        )}
      </Card>
    </div>
  )
}

export default Backup
