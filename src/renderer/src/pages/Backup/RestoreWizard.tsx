import React, { useState } from 'react'
import { Button, Card, Select, Switch, Alert, Space, Table, Input } from '../../components/ui'
import { ArrowLeft } from 'lucide-react'
import type { BackupRecord } from '../../../../shared/types/table-design'
import { useConnectionStore } from '../../stores/connection.store'
import { useDatabaseStore } from '../../stores/database.store'
import { api } from '../../utils/ipc'
import { ErrorNotice } from '../../components/ErrorNotice'
import { getErrorMessage } from '../../utils/error-info'
import { useWizardConnection } from '../../hooks/useWizardConnection'

interface Props { onBack: () => void; records: BackupRecord[] }

const RestoreWizard: React.FC<Props> = ({ onBack, records }) => {
  const [step, setStep] = useState(0)
  const [sourceType, setSourceType] = useState<'file' | 'history'>('history')
  const [selectedRecord, setSelectedRecord] = useState<string | null>(null)
  const [filePath, setFilePath] = useState('')
  const [targetDb, setTargetDb] = useState('')
  const [createNew, setCreateNew] = useState(false)
  const [newDbName, setNewDbName] = useState('')
  const [dropExisting, setDropExisting] = useState(false)
  const [progress, setProgress] = useState(0)
  const [loading, setLoading] = useState(false)
  const [logs, setLogs] = useState<string[]>([])
  const [result, setResult] = useState<{ success: boolean; message?: string } | null>(null)

  const { connId, connectionName, switched } = useWizardConnection()
  const databases = useDatabaseStore((s) => connId ? s.databases[connId] ?? [] : [])

  const execute = async () => {
    if (!connId) return
    setLoading(true); setProgress(0); setLogs([])
    try {
      const source = sourceType === 'history' ? records.find((r) => r.id === selectedRecord)?.filePath ?? '' : filePath
      const resolvedTargetDb = createNew ? newDbName.trim() : targetDb.trim()
      if (!source) throw new Error('请选择备份来源')
      if (!resolvedTargetDb) throw new Error('请选择目标数据库')
      setLogs((l) => [...l, `开始恢复: ${source}`])
      await api.backup.restore(connId, source, {
        targetDb: resolvedTargetDb,
        createNew,
        newDbName: createNew ? resolvedTargetDb : '',
        dropExisting,
      })
      setProgress(100)
      setLogs((l) => [...l, '恢复完成'])
      setResult({ success: true })
    } catch (e: any) {
      setLogs((l) => [...l, '恢复失败'])
      setResult({ success: false, message: getErrorMessage(e, '恢复失败') })
    } finally { setLoading(false) }
  }

  const stepTitles = ['选择备份', '目标数据库', '选项', '确认', '执行']

  const renderStep = () => {
    switch (step) {
      case 0:
        return (
          <Space style={{ flexDirection: 'column', alignItems: 'flex-start', width: '100%' }}>
            <Select value={sourceType} onChange={(v) => setSourceType(v)} style={{ width: 200 }}
              options={[{ value: 'history', label: '从备份历史' }, { value: 'file', label: '从文件' }]} />
            {sourceType === 'history' ? (
              <Table dataSource={records.filter((r) => r.status === 'completed')}
                columns={[
                  { title: '数据库', dataIndex: 'databaseName', key: 'databaseName' },
                  { title: '类型', dataIndex: 'backupType', key: 'backupType', width: 100 },
                  { title: '时间', dataIndex: 'createdAt', key: 'createdAt', width: 170 },
                ]}
                rowKey="id" size="small"
                onRow={(r) => ({ onClick: () => setSelectedRecord(r.id), style: { cursor: 'pointer', background: selectedRecord === r.id ? 'var(--bg-hover)' : undefined } })}
              />
            ) : (
              <div style={{ display: 'flex', gap: 8, width: '100%' }}>
                <Input value={filePath} readOnly placeholder="请选择 .sql 或 .sql.gz 备份文件" style={{ flex: 1 }} />
                <Button onClick={async () => {
                  const picked = await api.dialog.openFile({ filters: [{ name: 'SQL 备份', extensions: ['sql', 'gz'] }] })
                  if (picked) setFilePath(picked)
                }}>选择文件</Button>
              </div>
            )}
          </Space>
        )
      case 1:
        return (
          <Space style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
            <div><Switch checked={createNew} onChange={setCreateNew} /> <span style={{ marginLeft: 8 }}>{createNew ? '新建数据库' : '已有数据库'}</span></div>
            {createNew ? (
              <Input value={newDbName} onChange={(e) => setNewDbName(e.target.value)} placeholder="新数据库名" style={{ width: 300 }} />
            ) : (
              <Select style={{ width: 300 }} value={targetDb || undefined} onChange={setTargetDb} placeholder="选择数据库"
                options={databases.map((d) => ({ value: d.name, label: d.name }))} />
            )}
          </Space>
        )
      case 2:
        return (
          <Space style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
            <div><Switch checked={dropExisting} onChange={setDropExisting} /> <span style={{ marginLeft: 8 }}>{dropExisting ? '恢复前删除已有表' : '保留已有表'}</span></div>
            {dropExisting && <Alert type="warning" message="警告：恢复前将删除目标数据库中的已有表" />}
          </Space>
        )
      case 3:
        return (
          <Card size="small">
            <p><strong>源文件：</strong>{sourceType === 'history' ? records.find((r) => r.id === selectedRecord)?.filePath : filePath}</p>
            <p><strong>目标数据库：</strong>{createNew ? newDbName : targetDb}</p>
            <p><strong>删除已有表：</strong>{dropExisting ? '是' : '否'}</p>
            <Alert type="warning" message="请确认以上信息无误后再执行恢复" />
          </Card>
        )
      case 4:
        return (
          <div style={{ padding: 24 }}>
            {!result ? (
              <>
                <div style={{ width: '100%', height: 7, background: 'var(--bg-inset)', borderRadius: 9999, overflow: 'hidden', marginBottom: 16 }}>
                  <div style={{ width: `${progress}%`, height: '100%', background: 'var(--accent)', borderRadius: 9999, transition: 'width 0.3s' }} />
                </div>
                <Button type="primary" size="large" loading={loading} onClick={execute}>开始恢复</Button>
              </>
            ) : (
              result.success ? <Alert type="success" message="恢复完成" description={result.message} /> : <ErrorNotice error={result.message} fallbackTitle="恢复失败" />
            )}
            {logs.length > 0 && (
              <pre style={{ marginTop: 12, maxHeight: 200, overflow: 'auto', background: 'var(--bg-editor)', border: '1px solid var(--border-light)', padding: 12, borderRadius: 12, fontSize: 12, fontFamily: 'var(--font-mono)' }}>{logs.join('\n')}</pre>
            )}
          </div>
        )
    }
  }

  return (
    <div style={{ padding: 16 }}>
      <div className={`wizard-target ${switched ? 'switched' : ''}`} title={switched ? '侧栏已切换到其他连接，本向导仍作用于该连接' : undefined}>
        <span className="wizard-target-dot" />
        目标连接 <strong>{connectionName || '未选择'}</strong>
        {switched && <span>· 侧栏已切换，本向导仍作用于该连接</span>}
      </div>
      <Button icon={<ArrowLeft size={13.5} strokeWidth={1.8} />} onClick={onBack} style={{ marginBottom: 16 }}>返回</Button>
      <div style={{ display: 'flex', marginBottom: 24 }}>
        {stepTitles.map((t, i) => (
          <div key={i} style={{ flex: 1, textAlign: 'center' }}>
            <div style={{ width: 28, height: 28, borderRadius: '50%', background: i <= step ? 'var(--accent-solid)' : 'var(--bg-hover)', color: i <= step ? 'var(--accent-fg)' : 'var(--text-muted)', transition: 'background-color var(--dur-base) ease, color var(--dur-base) ease', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12 }}>{i + 1}</div>
            <div style={{ fontSize: 12, marginTop: 4, color: i <= step ? 'var(--text-primary)' : 'var(--text-muted)' }}>{t}</div>
          </div>
        ))}
      </div>
      <Card>{renderStep()}</Card>
      <div style={{ marginTop: 16, display: 'flex', justifyContent: 'space-between' }}>
        <Button disabled={step === 0} onClick={() => setStep((s) => s - 1)}>上一步</Button>
        {step < stepTitles.length - 1 && <Button type="primary" onClick={() => setStep((s) => s + 1)}>下一步</Button>}
      </div>
    </div>
  )
}

export default RestoreWizard
