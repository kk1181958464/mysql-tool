import { useConnectionStore } from '../../stores/connection.store'
import { useAppStore } from '../../stores/app.store'
import { useTabStore, type QueryTab } from '../../stores/tab.store'

const PAGE_LABELS: Record<string, string> = {
  query: '查询编辑器',
  data: '数据浏览',
  design: '表设计',
  performance: '性能分析',
  'import-export': '导入导出',
  objects: '对象管理',
  backup: '备份恢复',
}

export default function StatusBar() {
  const activeConnectionId = useConnectionStore((s) => s.activeConnectionId)
  const conn = useConnectionStore((s) => (s.activeConnectionId ? s.connections.find((c) => c.id === s.activeConnectionId) : undefined))
  const status = useConnectionStore((s) => (s.activeConnectionId ? s.connectionStatuses[s.activeConnectionId] : null))
  const selectedDatabase = useAppStore((s) => s.selectedDatabase)
  const currentTabType = useTabStore((s) => s.tabs.find((t) => t.id === s.activeTabId)?.type || '')
  const currentQueryResult = useTabStore((s) => {
    const active = s.tabs.find((t) => t.id === s.activeTabId)
    return active?.type === 'query' ? (active as QueryTab).result : null
  })

  const connected = status?.connected ?? false
  const result = currentQueryResult

  return (
    <div className="status-bar">
      <div className="status-section">
        <span className={`status-dot ${connected ? 'connected' : 'disconnected'}`} />
        <span className="status-value">
          {conn ? conn.name || `${conn.host}:${conn.port}` : '未连接'}
        </span>
      </div>

      {status?.currentDatabase && (
        <div className="status-section">
          <span className="status-label">DB:</span>
          <span className="status-value">{status.currentDatabase}</span>
        </div>
      )}

      {selectedDatabase && !status?.currentDatabase && (
        <div className="status-section">
          <span className="status-label">DB:</span>
          <span className="status-value">{selectedDatabase}</span>
        </div>
      )}

      <div className="status-section">
        <span className="status-label">{PAGE_LABELS[currentTabType] || ''}</span>
      </div>

      <div className="status-spacer" />

      {result && (
        <>
          <div className="status-section">
            <span className="status-label">行数</span>
            <span className="status-value">{result.rowCount.toLocaleString()}</span>
          </div>
          <div className="status-section">
            <span className="status-label">耗时</span>
            <span className="status-value">{result.executionTime}ms</span>
          </div>
        </>
      )}

      {connected && status?.serverVersion && (
        <div className="status-section">
          <span className="status-label">MySQL</span>
          <span className="status-value">{status.serverVersion}</span>
        </div>
      )}
    </div>
  )
}
