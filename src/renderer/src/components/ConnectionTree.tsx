import { useState, useMemo, useEffect, useRef, useLayoutEffect } from 'react'
import { Tree, Empty, Modal, Button, Select, toast } from './ui'
import {
  Database,
  Table2,
  Eye,
  Code2,
  Zap,
  Clock,
  Folder,
  FolderOpen,
  Pencil,
  Trash2,
  RefreshCw,
  Plus,
  Eraser,
  FilePenLine,
  Download,
} from 'lucide-react'
import { useConnectionStore } from '../stores/connection.store'
import { useDatabaseStore } from '../stores/database.store'
import { useTabStore } from '../stores/tab.store'
import { useAppStore, OPEN_CONNECTION_MANAGER_EVENT } from '../stores/app.store'
import { ErrorNotice } from './ErrorNotice'
import { getErrorMessage } from '../utils/error-info'
import { api } from '../utils/ipc'
import { quoteId } from '../pages/DataBrowser/table-pagination'

interface TreeNode {
  key: string
  title: React.ReactNode
  icon?: React.ReactNode
  children?: TreeNode[]
  isLeaf?: boolean
}

interface Props {
  filterText?: string
}

function ConnectionErrorCard({ connectionId, message }: { connectionId: string; message: string }) {
  const connect = useConnectionStore((s) => s.connect)
  return (
    <ErrorNotice
      key={message}
      error={message}
      fallbackTitle="连接失败"
      style={{ margin: '10px 12px' }}
      onRetry={() => connect(connectionId)}
      actions={(
        <Button
          size="small"
          icon={<Pencil size={12.5} strokeWidth={1.75} />}
          onClick={() => window.dispatchEvent(new CustomEvent(OPEN_CONNECTION_MANAGER_EVENT, { detail: { connectionId } }))}
        >
          编辑连接
        </Button>
      )}
    />
  )
}

const TREE_SKELETON_WIDTHS = [62, 48, 74, 55, 40, 68]

export default function ConnectionTree({ filterText = '' }: Props) {
  const activeConnectionId = useConnectionStore((s) => s.activeConnectionId)
  const connectionStatuses = useConnectionStore((s) => s.connectionStatuses)
  const databases = useDatabaseStore((s) => s.databases)
  const tables = useDatabaseStore((s) => s.tables)
  const databaseOpenStates = useDatabaseStore((s) => s.databaseOpenStates)
  const loadDatabases = useDatabaseStore((s) => s.loadDatabases)
  const loadTables = useDatabaseStore((s) => s.loadTables)
  const loadingDatabases = useDatabaseStore((s) => s.loadingDatabases)
  const isDatabaseOpen = useDatabaseStore((s) => s.isDatabaseOpen)
  const setDatabaseOpen = useDatabaseStore((s) => s.setDatabaseOpen)
  const clearDatabaseData = useDatabaseStore((s) => s.clearDatabaseData)
  const addDataTab = useTabStore((s) => s.addDataTab)
  const addDesignTab = useTabStore((s) => s.addDesignTab)
  const addQueryTab = useTabStore((s) => s.addQueryTab)
  const addObjectsTab = useTabStore((s) => s.addObjectsTab)
  const renameTableInTabs = useTabStore((s) => s.renameTable)
  const removeTabsByIds = useTabStore((s) => s.removeTabsByIds)
  const clearQueryDatabaseByConnectionAndDb = useTabStore((s) => s.clearQueryDatabaseByConnectionAndDb)
  const selectedDatabase = useAppStore((s) => s.selectedDatabase)
  const setSelectedDatabase = useAppStore((s) => s.setSelectedDatabase)
  const [expandedKeysByConnection, setExpandedKeysByConnection] = useState<Record<string, string[]>>({})
  const expandedKeys = activeConnectionId ? expandedKeysByConnection[activeConnectionId] ?? [] : []
  const setExpandedKeys = (updater: string[] | ((prev: string[]) => string[])) => {
    if (!activeConnectionId) return
    setExpandedKeysByConnection((prev) => {
      const current = prev[activeConnectionId] ?? []
      const next = typeof updater === 'function' ? updater(current) : updater
      if (next.length === current.length && next.every((key, index) => key === current[index])) return prev
      return { ...prev, [activeConnectionId]: next }
    })
  }
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const [contextMenu, setContextMenu] = useState<{ key: string; x: number; y: number } | null>(null)
  const contextMenuRef = useRef<HTMLDivElement | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ dbName: string } | null>(null)
  const [deleteTableConfirm, setDeleteTableConfirm] = useState<{ dbName: string; tableName: string } | null>(null)
  const [truncateConfirm, setTruncateConfirm] = useState<{ dbName: string; tableName: string } | null>(null)
  const [renameTable, setRenameTable] = useState<{ dbName: string; tableName: string; newName: string } | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [editDb, setEditDb] = useState<{ dbName: string; charset: string; collation: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [exportSql, setExportSql] = useState<{ dbName: string; tableName: string; includeData: boolean; sql: string; isDb?: boolean } | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewLoadingText, setPreviewLoadingText] = useState('正在生成导出预览...')
  const [exporting, setExporting] = useState(false)
  const [exportModalOpen, setExportModalOpen] = useState(false)
  const [exportProgress, setExportProgress] = useState<{ current: string; done: number; total: number; rows: number; totalRows?: number; finished?: boolean; cancelled?: boolean } | null>(null)
  const exportCancelledRef = useRef(false)
  const exportTaskIdRef = useRef<string | null>(null)
  const exportSessionActiveRef = useRef(false)
  const [dbRemarks, setDbRemarks] = useState<Record<string, string>>({})
  const [remarkEdit, setRemarkEdit] = useState<{ dbName: string; value: string } | null>(null)
  const [closeDbConfirm, setCloseDbConfirm] = useState<{ dbName: string; tabIdsToClose: string[]; dirtyCount: number } | null>(null)
  const [noticeModal, setNoticeModal] = useState<{ title: string; message: string; isError?: boolean } | null>(null)
  const showError = (error: unknown, title = '操作失败') => setNoticeModal({ title, message: getErrorMessage(error, title), isError: true })
  const showInfo = (message: string) => setNoticeModal({ title: '提示', message })

  useEffect(() => {
    const off = api.onExportProgress((data) => {
      if (!exportSessionActiveRef.current) return
      setExportProgress((prev) => {
        if (!prev) return data
        if (prev.cancelled || prev.finished) return prev
        return { ...prev, ...data }
      })
    })
    return off
  }, [])

  useEffect(() => {
    let mounted = true
    ;(async () => {
      try {
        const remarks = await api.store.getSettings('db-remarks')
        if (!mounted || !remarks) return
        const parsed = typeof remarks === 'string' ? JSON.parse(remarks) : remarks
        if (parsed && typeof parsed === 'object') {
          setDbRemarks(parsed as Record<string, string>)
        }
      } catch {
        // ignore invalid persisted remarks
      }
    })()
    return () => { mounted = false }
  }, [])

  const dbs = activeConnectionId ? databases[activeConnectionId] ?? [] : []
  const isLoading = activeConnectionId ? loadingDatabases[activeConnectionId] : false
  const connectionStatus = activeConnectionId ? connectionStatuses[activeConnectionId] : null
  const isConnected = connectionStatus?.connected
  const connectionError = connectionStatus?.error
  const filter = filterText.toLowerCase().trim()

  const logTreeDebug = (_event: string, _payload?: unknown) => {}

  // 点击外部或滚动时关闭右键菜单
  useEffect(() => {
    const isInsideContextMenu = (target: EventTarget | null): boolean => {
      if (!target || !(target instanceof Node)) return false
      return contextMenuRef.current?.contains(target) ?? false
    }

    const handlePointerDownCapture = (event: PointerEvent | MouseEvent) => {
      if (isInsideContextMenu(event.target)) return
      setContextMenu(null)
    }
    const handleScroll = () => setContextMenu(null)
    const handleGlobalClose = () => setContextMenu(null)
    window.addEventListener('pointerdown', handlePointerDownCapture, true)
    document.addEventListener('scroll', handleScroll, true)
    window.addEventListener('app:close-context-menus', handleGlobalClose as EventListener)
    return () => {
      window.removeEventListener('pointerdown', handlePointerDownCapture, true)
      document.removeEventListener('scroll', handleScroll, true)
      window.removeEventListener('app:close-context-menus', handleGlobalClose as EventListener)
    }
  }, [])

  useLayoutEffect(() => {
    if (!contextMenu || !contextMenuRef.current) return

    const menuEl = contextMenuRef.current
    const rect = menuEl.getBoundingClientRect()
    let nextX = contextMenu.x
    let nextY = contextMenu.y

    if (rect.right > window.innerWidth - 8) {
      nextX = Math.max(8, window.innerWidth - rect.width - 8)
    }
    if (rect.bottom > window.innerHeight - 8) {
      nextY = Math.max(8, window.innerHeight - rect.height - 8)
    }

    if (nextX !== contextMenu.x || nextY !== contextMenu.y) {
      setContextMenu({ ...contextMenu, x: nextX, y: nextY })
    }
  }, [contextMenu])

  // 当连接成功且没有数据库列表时，触发加载
  useEffect(() => {
    if (activeConnectionId && isConnected && dbs.length === 0 && !isLoading) {
      loadDatabases(activeConnectionId)
    }
  }, [activeConnectionId, isConnected])

  // 切换连接时，重置树展开/选中状态，避免复用上一个连接的展开节点
  useEffect(() => {
    setSelectedKeys([])
    setSelectedDatabase(null)
  }, [activeConnectionId])

  // 连接断开时也重置展开状态；重连后默认保持折叠
  useEffect(() => {
    if (!isConnected) {
      setSelectedKeys([])
      setSelectedDatabase(null)
    }
  }, [activeConnectionId, isConnected])

  useEffect(() => {
    const connectedIds = new Set(Object.keys(connectionStatuses))
    setExpandedKeysByConnection((prev) => {
      let changed = false
      const next = { ...prev }
      for (const id of Object.keys(next)) {
        if (!connectedIds.has(id)) {
          delete next[id]
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [connectionStatuses])

  const treeData: TreeNode[] = useMemo(() => {
    return dbs.map((db) => {
      const dbKey = `db:${db.name}`
      const stateKey = activeConnectionId ? `${activeConnectionId}:${db.name}` : ''
      const dbOpen = activeConnectionId ? databaseOpenStates[stateKey] === true : false
      const tbls = activeConnectionId ? tables[`${activeConnectionId}:${db.name}`] ?? [] : []
      const realTables = tbls.filter((t) => t.type === 'TABLE')
      const views = tbls.filter((t) => t.type === 'VIEW')
      const tablesLoaded = tbls.length > 0 || tables[`${activeConnectionId}:${db.name}`] !== undefined

      const remarkKey = `${activeConnectionId}:${db.name}`
      const remark = dbRemarks[remarkKey] || ''

      // 左侧搜索只匹配数据库名和备注名（表名在右侧对象页搜索）
      const dbNameMatch = !!(filter && (
        db.name.toLowerCase().includes(filter) ||
        remark.toLowerCase().includes(filter)
      ))
      if (filter && !dbNameMatch) return null

      const children: TreeNode[] = []

      if (dbOpen) {
        children.push({
          key: `folder:${db.name}:tables`,
          title: (
            <span className="tree-folder-row">
              <span>表</span>
              {tablesLoaded && <span className="tree-count-pill">{realTables.length}</span>}
            </span>
          ),
          icon: <Table2 size={13.5} strokeWidth={1.7} />,
          children: realTables.map((t) => ({
            key: `table:${db.name}:${t.name}`,
            title: t.name,
            icon: <Table2 size={13} strokeWidth={1.65} style={{ opacity: 0.72 }} />,
            isLeaf: true,
          })),
        })

        children.push({
          key: `folder:${db.name}:views`,
          title: (
            <span className="tree-folder-row">
              <span>视图</span>
              {tablesLoaded && <span className="tree-count-pill">{views.length}</span>}
            </span>
          ),
          icon: <Eye size={13.5} strokeWidth={1.7} />,
          children: views.map((v) => ({
            key: `view:${db.name}:${v.name}`,
            title: v.name,
            icon: <Eye size={13} strokeWidth={1.65} style={{ opacity: 0.72 }} />,
            isLeaf: true,
          })),
        })

        if (!filter) {
          children.push(
            { key: `folder:${db.name}:procedures`, title: '存储过程', icon: <Code2 size={13.5} strokeWidth={1.65} style={{ opacity: 0.72 }} />, children: [] },
            { key: `folder:${db.name}:functions`, title: '函数', icon: <Code2 size={13.5} strokeWidth={1.65} style={{ opacity: 0.72 }} />, children: [] },
            { key: `folder:${db.name}:triggers`, title: '触发器', icon: <Zap size={13.5} strokeWidth={1.65} style={{ opacity: 0.72 }} />, children: [] },
            { key: `folder:${db.name}:events`, title: '事件', icon: <Clock size={13.5} strokeWidth={1.65} style={{ opacity: 0.72 }} />, children: [] },
          )
        }
      }

      const titleNode = remark
        ? (
          <span className={dbOpen ? 'db-node-open' : 'db-node-closed'}>
            {db.name} <span style={{ color: 'var(--text-muted)', fontSize: 11, fontWeight: 400, marginLeft: 5, opacity: 0.85 }}>{remark}</span>
          </span>
        )
        : (
          <span className={dbOpen ? 'db-node-open' : 'db-node-closed'}>
            {db.name}
          </span>
        )
      return {
        key: dbKey,
        title: titleNode,
        icon: <Database size={13} strokeWidth={1.65} className={dbOpen ? 'db-icon-open' : 'db-icon-closed'} />,
        children: dbOpen ? children : undefined,
      }
    }).filter(Boolean) as TreeNode[]
  }, [dbs, tables, activeConnectionId, filter, dbRemarks, databaseOpenStates])

  const closeDatabase = (dbName: string) => {
    if (!activeConnectionId) {
      logTreeDebug('closeDatabase.skip.no-active-connection', { dbName })
      return
    }

    // 若关闭的是当前库，则尝试切到“仍处于打开状态”的其他库，避免对象页消失
    const fallbackDb = (selectedDatabase === dbName)
      ? (dbs.find((d) => d.name !== dbName && databaseOpenStates[`${activeConnectionId}:${d.name}`] === true)?.name ?? null)
      : null

    const mainTabs = useTabStore.getState().tabs
    const tabIdsToClose = mainTabs
      .filter((tab) =>
        tab.connectionId === activeConnectionId &&
        tab.database === dbName &&
        (tab.type === 'objects' || tab.type === 'data' || tab.type === 'design')
      )
      .map((tab) => tab.id)

    const dirtyCount = mainTabs.filter((tab) =>
      tab.connectionId === activeConnectionId &&
      tab.database === dbName &&
      (tab.type === 'data' || tab.type === 'design') &&
      tab.isDirty
    ).length

    logTreeDebug('closeDatabase.request', {
      dbName,
      activeConnectionId,
      dirtyCount,
      tabIdsToClose,
      selectedDatabase,
      expandedKeys,
      fallbackDb,
    })

    if (dirtyCount > 0) {
      logTreeDebug('closeDatabase.blocked-by-dirty-tabs', { dbName, dirtyCount, tabIdsToClose })
      setCloseDbConfirm({ dbName, tabIdsToClose, dirtyCount })
      return
    }

    setDatabaseOpen(activeConnectionId, dbName, false)
    removeTabsByIds(tabIdsToClose)
    clearQueryDatabaseByConnectionAndDb(activeConnectionId, dbName)

    // 切换到其它仍打开的库（若存在）
    if (selectedDatabase === dbName) {
      if (fallbackDb) {
        setSelectedDatabase(fallbackDb)
        setSelectedKeys([`db:${fallbackDb}`])
        addObjectsTab(activeConnectionId, fallbackDb)
      } else {
        setSelectedDatabase(null)
      }
    }

    setExpandedKeys((prev) => {
      const removed = prev.filter((k) => k !== `db:${dbName}` && !k.startsWith(`folder:${dbName}:`) && !k.startsWith(`table:${dbName}:`) && !k.startsWith(`view:${dbName}:`))
      const next = (fallbackDb && selectedDatabase === dbName && !removed.includes(`db:${fallbackDb}`))
        ? [...removed, `db:${fallbackDb}`]
        : removed
      logTreeDebug('closeDatabase.expanded-keys-updated', { dbName, prev, next, fallbackDb })
      return next
    })
  }

  const handleExpand = async (keys: string[]) => {
    setContextMenu(null)
    const newKey = keys.find((k) => !expandedKeys.includes(k))

    if (newKey?.startsWith('db:') && activeConnectionId) {
      const dbName = newKey.slice(3)
      ensureDatabaseOpen(dbName)
      setSelectedDatabase(dbName)
      await loadTables(activeConnectionId, dbName)
      setExpandedKeys(keys)
      return
    }

    setExpandedKeys(keys)
  }

  const ensureDatabaseOpen = (dbName: string): boolean => {
    if (!activeConnectionId) return false
    const key = `${activeConnectionId}:${dbName}`
    const open = databaseOpenStates[key] === true
    if (!open) {
      setDatabaseOpen(activeConnectionId, dbName, true)
    }
    return open
  }

  const openDatabaseAndReveal = async (dbName: string) => {
    if (!activeConnectionId) return
    ensureDatabaseOpen(dbName)
    setSelectedKeys([`db:${dbName}`])
    setSelectedDatabase(dbName)
    setExpandedKeys((prev) => (prev.includes(`db:${dbName}`) ? prev : [...prev, `db:${dbName}`]))
    await loadTables(activeConnectionId, dbName)
    addObjectsTab(activeConnectionId, dbName)
  }

  const handleSelect = (_keys: string[], info: { node: TreeNode }) => {
    setContextMenu(null)
    const key = info.node.key
    setSelectedKeys([key])
    let dbName = ''
    if (key.startsWith('db:')) {
      dbName = key.slice(3)
      setSelectedDatabase(dbName)
      const dbOpen = activeConnectionId ? isDatabaseOpen(activeConnectionId, dbName) : false
      if (dbOpen && activeConnectionId) {
        addObjectsTab(activeConnectionId, dbName)
      }
      return
    } else if (key.startsWith('folder:')) {
      dbName = key.split(':')[1]
    } else if (key.startsWith('table:') || key.startsWith('view:')) {
      dbName = key.split(':')[1]
    }
    if (dbName) {
      ensureDatabaseOpen(dbName)
      setSelectedDatabase(dbName)
      // 如果已有对象 tab，切换到对应数据库
      if (activeConnectionId && useTabStore.getState().tabs.some(t => t.type === 'objects')) {
        addObjectsTab(activeConnectionId, dbName)
      }
    }
  }

  const handleDoubleClick = async (node: TreeNode) => {
    setContextMenu(null)
    const key = node.key
    if (key.startsWith('db:')) {
      const dbName = key.slice(3)
      const dbOpen = activeConnectionId ? isDatabaseOpen(activeConnectionId, dbName) : false

      if (!dbOpen) {
        await openDatabaseAndReveal(dbName)
        return
      }

      setSelectedDatabase(dbName)
      setSelectedKeys([key])
      return
    } else if (key.startsWith('folder:')) {
      const dbName = key.split(':')[1]
      ensureDatabaseOpen(dbName)
      setSelectedDatabase(dbName)
      if (activeConnectionId) addObjectsTab(activeConnectionId, dbName)
    } else if (key.startsWith('table:') || key.startsWith('view:')) {
      const parts = key.split(':')
      ensureDatabaseOpen(parts[1])
      setSelectedDatabase(parts[1])
      if (activeConnectionId) addDataTab(activeConnectionId, parts[1], parts[2])
    }
  }

  const handleContextMenu = (e: React.MouseEvent, node: { key: string }) => {
    e.preventDefault()
    e.stopPropagation()
    logTreeDebug('menu.open', { key: node.key, x: e.clientX, y: e.clientY })
    setContextMenu({ key: node.key, x: e.clientX, y: e.clientY })
  }

  const handleMenuClick = async (action: string, targetNodeKey?: string) => {
    if (!activeConnectionId) {
      logTreeDebug('menu.skip.no-active-connection', { action, targetNodeKey, contextMenuKey: contextMenu?.key })
      return
    }
    const nodeKey = targetNodeKey ?? contextMenu?.key
    if (!nodeKey) {
      logTreeDebug('menu.skip.no-node-key', { action, targetNodeKey, contextMenuKey: contextMenu?.key })
      return
    }
    logTreeDebug('menu.click', { action, nodeKey, activeConnectionId })
    setContextMenu(null)

    if (nodeKey.startsWith('db:')) {
      const dbName = nodeKey.slice(3)
      switch (action) {
        case 'openDatabase':
          await openDatabaseAndReveal(dbName)
          break
        case 'closeDatabase':
          logTreeDebug('menu.action.closeDatabase', { dbName })
          closeDatabase(dbName)
          break
        case 'newQuery':
          setSelectedDatabase(dbName)
          addQueryTab(activeConnectionId, dbName)
          break
        case 'createTable':
          addDesignTab(activeConnectionId, dbName, null)
          break
        case 'exportStructure':
          await exportDbSql(dbName, false)
          break
        case 'exportAll':
          await exportDbSql(dbName, true)
          break
        case 'refresh':
          await loadDatabases(activeConnectionId, true)
          break
        case 'edit':
          try {
            const result = await api.query.execute(activeConnectionId,
              'SELECT DEFAULT_CHARACTER_SET_NAME, DEFAULT_COLLATION_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?',
              undefined,
              { params: [dbName] }
            )
            if (result.rows?.[0]) {
              setEditDb({
                dbName,
                charset: String(result.rows[0].DEFAULT_CHARACTER_SET_NAME || 'utf8mb4'),
                collation: String(result.rows[0].DEFAULT_COLLATION_NAME || 'utf8mb4_general_ci')
              })
            }
          } catch (e) {
            showError(e, '读取数据库字符集失败')
          }
          break
        case 'editRemark': {
          const rk = `${activeConnectionId}:${dbName}`
          setRemarkEdit({ dbName, value: dbRemarks[rk] || '' })
          break
        }
        case 'drop':
          setDeleteConfirm({ dbName })
          break
      }
    } else if (nodeKey.startsWith('folder:') && nodeKey.includes(':tables')) {
      const dbName = nodeKey.split(':')[1]
      if (action === 'newQuery') {
        setSelectedDatabase(dbName)
        addQueryTab(activeConnectionId, dbName)
      } else if (action === 'createTable') {
        addDesignTab(activeConnectionId, dbName, null)
      } else if (action === 'exportStructure') {
        await exportDbSql(dbName, false)
      } else if (action === 'exportAll') {
        await exportDbSql(dbName, true)
      } else if (action === 'refresh') {
        await loadDatabases(activeConnectionId, true)
      }
    } else if (nodeKey.startsWith('table:')) {
      const [, dbName, tableName] = nodeKey.split(':')
      switch (action) {
        case 'open':
          addDataTab(activeConnectionId, dbName, tableName)
          break
        case 'newQuery':
          setSelectedDatabase(dbName)
          addQueryTab(activeConnectionId, dbName, `SELECT * FROM \`${tableName}\` WHERE ?;`)
          break
        case 'design':
          addDesignTab(activeConnectionId, dbName, tableName)
          break
        case 'drop':
          setDeleteTableConfirm({ dbName, tableName })
          break
        case 'truncate':
          setTruncateConfirm({ dbName, tableName })
          break
        case 'rename':
          setRenameTable({ dbName, tableName, newName: tableName })
          break
        case 'exportStructure':
          await exportTableSql(dbName, tableName, false)
          break
        case 'exportAll':
          await exportTableSql(dbName, tableName, true)
          break
      }
    } else if (action === 'refresh') {
      await loadDatabases(activeConnectionId, true)
    }
  }

  const handleDeleteDb = async () => {
    if (!deleteConfirm || !activeConnectionId) return
    const { dbName } = deleteConfirm
    setDeleting(true)
    try {
      await api.query.execute(activeConnectionId, `DROP DATABASE ${quoteId(dbName)}`)

      const tabIdsToClose = useTabStore.getState().tabs
        .filter((tab) =>
          tab.connectionId === activeConnectionId &&
          tab.database === dbName &&
          (tab.type === 'objects' || tab.type === 'data' || tab.type === 'design')
        )
        .map((tab) => tab.id)
      removeTabsByIds(tabIdsToClose)

      clearQueryDatabaseByConnectionAndDb(activeConnectionId, dbName)

      clearDatabaseData(activeConnectionId, dbName)

      if (selectedDatabase === dbName) {
        setSelectedDatabase(null)
      }
      setExpandedKeys((prev) => prev.filter((k) =>
        k !== `db:${dbName}` &&
        !k.startsWith(`folder:${dbName}:`) &&
        !k.startsWith(`table:${dbName}:`) &&
        !k.startsWith(`view:${dbName}:`)
      ))

      await loadDatabases(activeConnectionId, true)
      setDeleteConfirm(null)
    } catch (e: any) {
      showError(e, '删除失败')
    } finally {
      setDeleting(false)
    }
  }

  const handleDeleteTable = async () => {
    if (!deleteTableConfirm || !activeConnectionId) return
    setDeleting(true)
    try {
      const { dbName, tableName } = deleteTableConfirm
      await api.query.execute(activeConnectionId, `DROP TABLE ${quoteId(dbName)}.${quoteId(tableName)}`)
      removeTabsByIds(useTabStore.getState().tabs
        .filter((tab) => tab.connectionId === activeConnectionId && tab.database === dbName
          && (tab.type === 'data' || tab.type === 'design') && (tab as { table?: string | null }).table === tableName)
        .map((tab) => tab.id))
      await loadTables(activeConnectionId, dbName, true)
      setDeleteTableConfirm(null)
    } catch (e: any) {
      showError(e, '删除失败')
    } finally {
      setDeleting(false)
    }
  }

  const handleTruncateTable = async () => {
    if (!truncateConfirm || !activeConnectionId) return
    setDeleting(true)
    try {
      await api.query.execute(activeConnectionId, `TRUNCATE TABLE ${quoteId(truncateConfirm.dbName)}.${quoteId(truncateConfirm.tableName)}`)
      await loadTables(activeConnectionId, truncateConfirm.dbName, true)
      setTruncateConfirm(null)
    } catch (e: any) {
      showError(e, '清空失败')
    } finally {
      setDeleting(false)
    }
  }

  const handleRenameTable = async () => {
    if (!renameTable || !activeConnectionId) return
    setSaving(true)
    try {
      await api.query.execute(activeConnectionId, `RENAME TABLE ${quoteId(renameTable.dbName)}.${quoteId(renameTable.tableName)} TO ${quoteId(renameTable.dbName)}.${quoteId(renameTable.newName)}`)
      await loadTables(activeConnectionId, renameTable.dbName, true)
      // 更新已打开的标签页
      renameTableInTabs(activeConnectionId, renameTable.dbName, renameTable.tableName, renameTable.newName)
      setRenameTable(null)
    } catch (e: any) {
      showError(e, '重命名失败')
    } finally {
      setSaving(false)
    }
  }

  const exportTableSql = async (dbName: string, tableName: string, includeData: boolean) => {
    if (!activeConnectionId) return
    setPreviewLoading(true)
    setPreviewLoadingText(includeData ? '正在生成结构 + 数据摘要预览...' : '正在生成结构预览...')
    try {
      const ddl = await api.meta.tableDDL(activeConnectionId, dbName, tableName)
      let sql = (typeof ddl === 'string' ? ddl : (ddl as any)?.ddl) || ''
      if (!sql.trimEnd().endsWith(';')) sql += ';'
      const isView = !/^\s*CREATE\s+(?:TEMPORARY\s+)?TABLE\b/i.test(sql)
      sql = `SET FOREIGN_KEY_CHECKS = 0;\n\n${isView ? 'DROP VIEW' : 'DROP TABLE'} IF EXISTS ${quoteId(tableName)};\n${sql}\n\nSET FOREIGN_KEY_CHECKS = 1;`
      if (includeData) {
        sql += `\n\n-- ----------------------------\n-- Records of ${quoteId(tableName)}\n-- ----------------------------\n-- INSERT statements omitted in preview. Click \"Download File\" to export the full structure and data.`
      }
      setExportSql({ dbName, tableName, includeData, sql })
    } catch (e: any) {
      showError(e, '导出失败')
    } finally {
      setPreviewLoading(false)
    }
  }

  const exportDbSql = async (dbName: string, includeData: boolean) => {
    if (!activeConnectionId) return
    setPreviewLoading(true)
    setPreviewLoadingText(includeData ? '正在生成结构 + 数据摘要预览...' : '正在生成结构预览...')
    try {
      // 强制刷新一次 tables，避免 UI 缓存不全导致主进程拿到残缺列表
      await loadTables(activeConnectionId, dbName, true)
      const tbls = useDatabaseStore.getState().tables[`${activeConnectionId}:${dbName}`] || []
      const previewTables = includeData ? tbls.slice(0, 3) : tbls
      const parts: string[] = ['SET NAMES utf8mb4;', 'SET FOREIGN_KEY_CHECKS = 0;', '']
      if (includeData) {
        parts.push('-- Preview summary only: showing the first 3 tables. Click "Download File" to export the full structure and data.')
        if (tbls.length > previewTables.length) {
          parts.push(`-- ${tbls.length - previewTables.length} more tables omitted from preview.`)
        }
        parts.push('')
      }
      for (const t of previewTables) {
        const ddl = await api.meta.tableDDL(activeConnectionId, dbName, t.name)
        let d = (typeof ddl === 'string' ? ddl : (ddl as any)?.ddl) || ''
        if (!d.trimEnd().endsWith(';')) d += ';'
        parts.push('-- ----------------------------')
        parts.push(`-- Table structure for \`${t.name}\``)
        parts.push('-- ----------------------------')
        parts.push(`${t.type === 'VIEW' ? 'DROP VIEW' : 'DROP TABLE'} IF EXISTS ${quoteId(t.name)};`)
        parts.push(d)
        if (includeData) {
          parts.push('')
          parts.push('-- ----------------------------')
          parts.push(`-- Records of \`${t.name}\``)
          parts.push('-- ----------------------------')
          parts.push('-- INSERT statements omitted in preview. Click "Download File" to export the full structure and data.')
        }
        parts.push('')
      }
      parts.push('SET FOREIGN_KEY_CHECKS = 1;')
      const sql = parts.join('\n')
      setExportSql({ dbName, tableName: dbName, includeData, sql, isDb: true })
    } catch (e: any) {
      showError(e, '导出失败')
    } finally {
      setPreviewLoading(false)
    }
  }

  const handleDownloadSql = async () => {
    if (!exportSql || !activeConnectionId) return
    const { dbName, tableName, includeData, isDb } = exportSql

    // 先弹文件选择框
    const filePath = await api.dialog.saveFile({
      defaultPath: `${tableName}.sql`,
      filters: [{ name: 'SQL Files', extensions: ['sql'] }],
    })
    if (!filePath) return

    setExportSql(null)

    if (!includeData) {
      // 仅结构也交给主进程：关闭外键检查、视图按依赖排序，整库时带上触发器/存储过程/事件
      try {
        await api.importExport.exportStructure(activeConnectionId, dbName, isDb ? [] : [tableName], filePath)
        toast.success('结构已导出')
      } catch (e: any) {
        showError(e, '导出失败')
      }
      return
    }

    // 含数据：交给主进程 exportToSQL（支持 JSON 列、drop/create、insertStyle、多表进度）
    setExporting(true)
    setExportModalOpen(true)
    exportSessionActiveRef.current = true
    exportCancelledRef.current = false
    try {
      let tables: string[]
      if (isDb) {
        tables = (useDatabaseStore.getState().tables[`${activeConnectionId}:${dbName}`] || []).map((t: any) => t.name)
      } else {
        tables = [tableName]
      }

      // 注意：此处 sql 参数仅用于 CSV/JSON；format=sql 时由 options.tables 驱动
      const taskId = crypto.randomUUID()
      exportTaskIdRef.current = taskId
      await api.importExport.exportData(activeConnectionId, dbName, '', filePath, 'sql', {
        taskId,
        tables,
        dropTable: true,
        createTable: true,
        includeData: true,
        insertStyle: 'single',
      })

      if (exportCancelledRef.current) {
        setExportProgress(prev => prev ? { ...prev, cancelled: true } : null)
      }
    } catch (e: any) {
      showError(e, '导出失败')
      setExportProgress(null)
      setExporting(false)
    }
  }

  const handleCopySql = async () => {
    if (!exportSql) return
    await window.api.clipboard.writeText(exportSql.sql)
    setExportSql(null)
    showInfo('已复制到剪贴板')
  }

  const CHARSETS = ['utf8mb4', 'utf8mb3', 'utf8', 'latin1', 'gbk', 'gb2312', 'gb18030', 'big5', 'ascii', 'binary']
  const COLLATIONS: Record<string, string[]> = {
    utf8mb4: ['utf8mb4_general_ci', 'utf8mb4_unicode_ci', 'utf8mb4_bin', 'utf8mb4_0900_ai_ci'],
    utf8mb3: ['utf8mb3_general_ci', 'utf8mb3_unicode_ci', 'utf8mb3_bin'],
    utf8: ['utf8_general_ci', 'utf8_unicode_ci', 'utf8_bin'],
    latin1: ['latin1_swedish_ci', 'latin1_general_ci', 'latin1_bin'],
    gbk: ['gbk_chinese_ci', 'gbk_bin'],
    gb2312: ['gb2312_chinese_ci', 'gb2312_bin'],
    gb18030: ['gb18030_chinese_ci', 'gb18030_bin'],
    big5: ['big5_chinese_ci', 'big5_bin'],
    ascii: ['ascii_general_ci', 'ascii_bin'],
    binary: ['binary'],
  }

  const handleSaveRemark = async () => {
    if (!remarkEdit || !activeConnectionId) return
    const key = `${activeConnectionId}:${remarkEdit.dbName}`
    const next = { ...dbRemarks }
    if (remarkEdit.value.trim()) next[key] = remarkEdit.value.trim()
    else delete next[key]
    setDbRemarks(next)
    await api.store.saveSettings('db-remarks', JSON.stringify(next))
    setRemarkEdit(null)
  }

  const handleEditDb = async () => {
    if (!editDb || !activeConnectionId) return
    setSaving(true)
    try {
      await api.query.execute(activeConnectionId,
        `ALTER DATABASE ${quoteId(editDb.dbName)} CHARACTER SET ${quoteId(editDb.charset)} COLLATE ${quoteId(editDb.collation)}`
      )
      setEditDb(null)
    } catch (e: any) {
      showError(e, '修改失败')
    } finally {
      setSaving(false)
    }
  }

  const getContextMenuItems = () => {
    if (!contextMenu) return []
    const nodeKey = contextMenu.key
    if (nodeKey.startsWith('db:')) {
      const dbName = nodeKey.slice(3)
      const dbOpen = activeConnectionId ? isDatabaseOpen(activeConnectionId, dbName) : false
      if (!dbOpen) {
        return [
          { key: 'openDatabase', label: '打开数据库', icon: <FolderOpen size={13} strokeWidth={1.7} /> },
          { type: 'divider' },
          { key: 'editRemark', label: '编辑备注', icon: <FilePenLine size={13} strokeWidth={1.7} /> },
          { key: 'edit', label: '编辑数据库', icon: <Pencil size={13} strokeWidth={1.7} /> },
          { key: 'drop', label: '删除数据库', danger: true, icon: <Trash2 size={13} strokeWidth={1.7} /> },
        ]
      }
      return [
        { key: 'closeDatabase', label: '关闭数据库', icon: <Folder size={13} strokeWidth={1.7} /> },
        { type: 'divider' },
        { key: 'newQuery', label: '新建查询', icon: <Code2 size={13} strokeWidth={1.7} /> },
        { key: 'createTable', label: '新建表', icon: <Plus size={13.5} strokeWidth={1.8} /> },
        { type: 'divider' },
        { key: 'exportStructure', label: '转储SQL(仅结构)', icon: <Download size={13} strokeWidth={1.7} /> },
        { key: 'exportAll', label: '转储SQL(结构+数据)', icon: <Download size={13} strokeWidth={1.7} /> },
        { type: 'divider' },
        { key: 'refresh', label: '刷新', icon: <RefreshCw size={12.5} strokeWidth={1.7} /> },
        { key: 'editRemark', label: '编辑备注', icon: <FilePenLine size={13} strokeWidth={1.7} /> },
        { key: 'edit', label: '编辑数据库', icon: <Pencil size={13} strokeWidth={1.7} /> },
        { key: 'drop', label: '删除数据库', danger: true, icon: <Trash2 size={13} strokeWidth={1.7} /> },
      ]
    }
    if (nodeKey.startsWith('folder:') && nodeKey.includes(':tables')) {
      return [
        { key: 'newQuery', label: '新建查询', icon: <Code2 size={13} strokeWidth={1.7} /> },
        { key: 'createTable', label: '新建表', icon: <Plus size={13.5} strokeWidth={1.8} /> },
        { type: 'divider' },
        { key: 'exportStructure', label: '转储SQL(仅结构)', icon: <Download size={13} strokeWidth={1.7} /> },
        { key: 'exportAll', label: '转储SQL(结构+数据)', icon: <Download size={13} strokeWidth={1.7} /> },
        { type: 'divider' },
        { key: 'refresh', label: '刷新', icon: <RefreshCw size={12.5} strokeWidth={1.7} /> },
      ]
    }
    if (nodeKey.startsWith('table:')) {
      return [
        { key: 'open', label: '打开表', icon: <FolderOpen size={13} strokeWidth={1.7} /> },
        { key: 'newQuery', label: '新建查询', icon: <Code2 size={13} strokeWidth={1.7} /> },
        { key: 'design', label: '编辑表', icon: <Pencil size={13} strokeWidth={1.7} /> },
        { key: 'rename', label: '重命名', icon: <FilePenLine size={13} strokeWidth={1.7} /> },
        { key: 'truncate', label: '清空表', danger: true, icon: <Eraser size={13} strokeWidth={1.7} /> },
        { key: 'drop', label: '删除表', danger: true, icon: <Trash2 size={13} strokeWidth={1.7} /> },
        { type: 'divider' },
        { key: 'exportStructure', label: '转储SQL(仅结构)', icon: <Download size={13} strokeWidth={1.7} /> },
        { key: 'exportAll', label: '转储SQL(结构+数据)', icon: <Download size={13} strokeWidth={1.7} /> },
      ]
    }
    return [
      { key: 'refresh', label: '刷新', icon: <RefreshCw size={12.5} strokeWidth={1.7} /> },
    ]
  }

  if (!activeConnectionId) {
    return <Empty description="选择一个连接开始浏览数据库" icon={<Database size={28} strokeWidth={1.4} />} />
  }

  if (connectionError && activeConnectionId) {
    return <ConnectionErrorCard connectionId={activeConnectionId} message={connectionError} />
  }

  if (!isConnected || isLoading) {
    return (
      <div className="tree-skeleton" aria-busy="true">
        <div className="tree-skeleton-label">{isConnected ? '正在加载数据库...' : '正在连接...'}</div>
        {TREE_SKELETON_WIDTHS.map((width, index) => (
          <div key={index} className="tree-skeleton-row" style={{ '--i': index } as React.CSSProperties}>
            <span className="tree-skeleton-icon" />
            <span className="ui-table-skeleton-line" style={{ width: `${width}%`, height: 10 }} />
          </div>
        ))}
      </div>
    )
  }

  if (dbs.length === 0) {
    return <Empty description="暂无数据库，请检查连接" icon={<Database size={28} strokeWidth={1.4} />} />
  }

  return (
    <>
      <div
        style={{ height: '100%', overflow: 'auto' }}
        onMouseDownCapture={(event) => {
          const target = event.target
          if (target instanceof Node && contextMenuRef.current?.contains(target)) {
            logTreeDebug('root.mousedown-capture.inside-menu.skip')
            return
          }
          logTreeDebug('root.mousedown-capture.close-menu', { targetTag: (event.target as HTMLElement)?.tagName })
          setContextMenu(null)
        }}
        onContextMenu={(e) => {
          const target = e.target
          if (target instanceof Node && contextMenuRef.current?.contains(target)) {
            logTreeDebug('root.contextmenu.inside-menu.skip')
            return
          }
          e.preventDefault()
          logTreeDebug('root.contextmenu.prevented-close-menu')
          setContextMenu(null)
        }}
      >
        <Tree
          treeData={treeData}
          expandedKeys={expandedKeys}
          selectedKeys={selectedKeys}
          onExpand={handleExpand}
          onSelect={handleSelect}
          onDoubleClick={handleDoubleClick}
          onContextMenu={handleContextMenu}
          style={{ background: 'transparent' }}
        />
        {contextMenu && (
          <div
            ref={contextMenuRef}
            className="context-menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onClick={() => setContextMenu(null)}
          >
            {getContextMenuItems().map((item: any, idx) =>
              item.type === 'divider' ? (
                <div key={idx} style={{ height: 1, background: 'var(--border)', margin: '4px 0' }} />
              ) : (
                <div
                  key={item.key}
                  className={`context-menu-item ${item.danger ? 'danger' : ''}`}
                  onClick={() => handleMenuClick(item.key, contextMenu.key)}
                >
                  {item.icon} {item.label}
                </div>
              )
            )}
          </div>
        )}
      </div>

      <Modal
        open={!!closeDbConfirm}
        title="关闭数据库"
        width={420}
        onClose={() => setCloseDbConfirm(null)}
        footer={
          <>
            <Button variant="default" onClick={() => setCloseDbConfirm(null)}>取消</Button>
            <Button
              variant="danger"
              onClick={() => {
                if (!activeConnectionId || !closeDbConfirm) return
                const { dbName, tabIdsToClose } = closeDbConfirm
                setDatabaseOpen(activeConnectionId, dbName, false)
                logTreeDebug('closeDatabase.force-confirmed', {
                  dbName,
                  activeConnectionId,
                  tabIdsToClose,
                  selectedDatabase,
                })
                if (selectedDatabase === dbName) {
                  setSelectedDatabase(null)
                }
                removeTabsByIds(tabIdsToClose)
                clearQueryDatabaseByConnectionAndDb(activeConnectionId, dbName)
                setExpandedKeys((prev) => {
                  const next = prev.filter((k) => k !== `db:${dbName}` && !k.startsWith(`folder:${dbName}:`) && !k.startsWith(`table:${dbName}:`) && !k.startsWith(`view:${dbName}:`))
                  logTreeDebug('closeDatabase.force-expanded-keys-updated', { dbName, prev, next })
                  return next
                })
                setCloseDbConfirm(null)
              }}
            >
              强制关闭
            </Button>
          </>
        }
      >
        <div style={{ padding: '8px 0' }}>
          <p style={{ marginBottom: 12 }}>
            数据库 <strong>{closeDbConfirm?.dbName}</strong> 下存在 <strong style={{ color: 'var(--warning)' }}>{closeDbConfirm?.dirtyCount}</strong> 个未保存标签页。
          </p>
          <p style={{ color: 'var(--text-muted)', fontSize: 12 }}>
            继续关闭将丢失这些标签的未保存修改。Query 标签会保留，但其数据库上下文会被清空。
          </p>
        </div>
      </Modal>

      <Modal
        open={!!deleteConfirm}
        title="删除数据库"
        width={400}
        onClose={() => setDeleteConfirm(null)}
        footer={
          <>
            <Button variant="default" onClick={() => setDeleteConfirm(null)}>取消</Button>
            <Button variant="danger" onClick={handleDeleteDb} disabled={deleting}>
              {deleting ? '删除中...' : '确认删除'}
            </Button>
          </>
        }
      >
        <div style={{ padding: '8px 0' }}>
          <p style={{ marginBottom: 12 }}>确定要删除数据库 <strong style={{ color: 'var(--error)' }}>{deleteConfirm?.dbName}</strong> 吗？</p>
          <p style={{ color: 'var(--text-muted)', fontSize: 12 }}>⚠️ 此操作不可恢复，数据库中的所有数据将被永久删除！</p>
        </div>
      </Modal>

      <Modal
        open={!!editDb}
        title="编辑数据库"
        width={400}
        onClose={() => setEditDb(null)}
        footer={
          <>
            <Button variant="default" onClick={() => setEditDb(null)}>取消</Button>
            <Button variant="primary" onClick={handleEditDb} disabled={saving}>
              {saving ? '保存中...' : '保存'}
            </Button>
          </>
        }
      >
        {editDb && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>数据库名称</label>
              <input
                value={editDb.dbName}
                disabled
                style={{ width: '100%', padding: '9px 12px', border: '1px solid transparent', borderRadius: 11, background: 'var(--bg-inset)', color: 'var(--text-muted)', opacity: 0.7 }}
              />
            </div>
            <div>
              <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>字符集</label>
              <Select
                value={editDb.charset}
                onChange={(v) => {
                  const newCharset = v as string
                  const collations = COLLATIONS[newCharset] || []
                  setEditDb({ ...editDb, charset: newCharset, collation: collations[0] || '' })
                }}
                options={CHARSETS.map(c => ({ value: c, label: c }))}
                style={{ width: '100%' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>排序规则</label>
              <Select
                value={editDb.collation}
                onChange={(v) => setEditDb({ ...editDb, collation: v as string })}
                options={(COLLATIONS[editDb.charset] || []).map(c => ({ value: c, label: c }))}
                style={{ width: '100%' }}
              />
            </div>
          </div>
        )}
      </Modal>

      {/* 编辑备注 */}
      <Modal
        open={!!remarkEdit}
        title={`编辑备注 - ${remarkEdit?.dbName}`}
        width={400}
        onClose={() => setRemarkEdit(null)}
        footer={
          <>
            <Button variant="default" onClick={() => setRemarkEdit(null)}>取消</Button>
            <Button variant="primary" onClick={handleSaveRemark}>保存</Button>
          </>
        }
      >
        {remarkEdit && (
          <div style={{ padding: '8px 0' }}>
            <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>备注（留空清除）</label>
            <input
              value={remarkEdit.value}
              onChange={(e) => setRemarkEdit({ ...remarkEdit, value: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') handleSaveRemark() }}
              placeholder="输入备注，如：生产库、测试库..."
              style={{ width: '100%', padding: '9px 12px', border: '1px solid var(--border)', borderRadius: 11, background: 'var(--bg-inset)', color: 'var(--text-primary)', outline: 'none' }}
              autoFocus
            />
          </div>
        )}
      </Modal>

      {/* 删除表确认 */}
      <Modal
        open={!!deleteTableConfirm}
        title="删除表"
        width={400}
        onClose={() => setDeleteTableConfirm(null)}
        footer={
          <>
            <Button variant="default" onClick={() => setDeleteTableConfirm(null)}>取消</Button>
            <Button variant="primary" onClick={handleDeleteTable} disabled={deleting} style={{ background: 'var(--error)' }}>
              {deleting ? '删除中...' : '确认删除'}
            </Button>
          </>
        }
      >
        <div style={{ padding: '8px 0' }}>
          <p style={{ marginBottom: 12 }}>确定要删除表 <strong style={{ color: 'var(--error)' }}>{deleteTableConfirm?.tableName}</strong> 吗？</p>
          <p style={{ color: 'var(--text-muted)', fontSize: 12 }}>⚠️ 此操作不可恢复，表中的所有数据将被永久删除！</p>
        </div>
      </Modal>

      {/* 清空表确认 */}
      <Modal
        open={!!truncateConfirm}
        title="清空表"
        width={400}
        onClose={() => setTruncateConfirm(null)}
        footer={
          <>
            <Button variant="default" onClick={() => setTruncateConfirm(null)}>取消</Button>
            <Button variant="primary" onClick={handleTruncateTable} disabled={deleting} style={{ background: 'var(--warning)' }}>
              {deleting ? '清空中...' : '确认清空'}
            </Button>
          </>
        }
      >
        <div style={{ padding: '8px 0' }}>
          <p style={{ marginBottom: 12 }}>确定要清空表 <strong style={{ color: 'var(--warning)' }}>{truncateConfirm?.tableName}</strong> 的所有数据吗？</p>
          <p style={{ color: 'var(--text-muted)', fontSize: 12 }}>⚠️ 此操作不可恢复，表结构将保留，但所有数据将被删除！</p>
        </div>
      </Modal>

      {/* 重命名表 */}
      <Modal
        open={!!renameTable}
        title="重命名表"
        width={400}
        onClose={() => setRenameTable(null)}
        footer={
          <>
            <Button variant="default" onClick={() => setRenameTable(null)}>取消</Button>
            <Button variant="primary" onClick={handleRenameTable} disabled={saving || !renameTable?.newName || renameTable?.newName === renameTable?.tableName}>
              {saving ? '保存中...' : '确认'}
            </Button>
          </>
        }
      >
        {renameTable && (
          <div style={{ padding: '8px 0' }}>
            <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>新表名</label>
            <input
              value={renameTable.newName}
              onChange={(e) => setRenameTable({ ...renameTable, newName: e.target.value })}
              style={{ width: '100%', padding: '9px 12px', border: '1px solid var(--border)', borderRadius: 11, background: 'var(--bg-inset)', color: 'var(--text-primary)', outline: 'none' }}
              autoFocus
            />
          </div>
        )}
      </Modal>

      {/* 生成预览中 */}
      <Modal open={previewLoading} title="正在生成预览..." width={420} onClose={() => {}} footer={null}>
        <div style={{ padding: '12px 0', color: 'var(--text-secondary)' }}>
          <div style={{ marginBottom: 8 }}>{previewLoadingText}</div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>将先展示摘要预览；完整结构 + 数据需点击「下载文件」后导出。</div>
        </div>
      </Modal>

      {/* 导出SQL */}
      <Modal
        open={!!exportSql}
        title={`导出 ${exportSql?.tableName}.sql`}
        width={600}
        onClose={() => setExportSql(null)}
        footer={
          <>
            <Button variant="default" onClick={() => setExportSql(null)}>取消</Button>
            {!exportSql?.includeData && <Button variant="default" onClick={handleCopySql}>复制到剪贴板</Button>}
            <Button variant="primary" loading={exporting} onClick={handleDownloadSql}>{exporting ? '导出中...' : '下载文件'}</Button>
          </>
        }
      >
        {exportSql && (
          <div>
            <div style={{ marginBottom: 8, color: 'var(--text-muted)', fontSize: 12 }}>
              {exportSql.includeData ? '结构 + 数据（摘要预览）' : '仅结构'} | {exportSql.sql.length.toLocaleString()} 字符 | {exportSql.sql.split('\n').length.toLocaleString()} 行
            </div>
            <textarea
              readOnly
              value={exportSql.sql}
              style={{
                width: '100%',
                height: 300,
                background: 'var(--bg-editor)',
                color: 'var(--text-primary)',
                padding: 14,
                borderRadius: 12,
                border: '1px solid var(--border-light)',
                fontSize: 12,
                fontFamily: 'var(--font-mono)',
                resize: 'vertical',
              }}
            />
          </div>
        )}
      </Modal>

      {/* 导出进度 */}
      <Modal
        open={exportModalOpen}
        title={exportProgress?.finished ? '导出完成' : exportProgress?.cancelled ? '导出已取消' : '正在导出...'}
        width={400}
        onClose={() => {}}
        footer={
          exportProgress?.finished ? (
            <Button variant="primary" onClick={() => { exportSessionActiveRef.current = false; setExportModalOpen(false); setExportProgress(null); setExporting(false) }}>完成</Button>
          ) : exportProgress?.cancelled ? (
            <Button variant="default" onClick={() => { exportSessionActiveRef.current = false; setExportModalOpen(false); setExportProgress(null); setExporting(false) }}>关闭</Button>
          ) : (
            <Button variant="danger" onClick={() => {
              exportCancelledRef.current = true
              exportSessionActiveRef.current = false
              if (exportTaskIdRef.current) void api.importExport.cancel(exportTaskIdRef.current).catch(() => {})
              setExportProgress(prev => ({ ...(prev ?? { current: '', done: 0, total: 0, rows: 0 }), cancelled: true }))
              setExporting(false)
            }}>取消</Button>
          )
        }
      >
        {exportProgress && (
          <div style={{ padding: '8px 0' }}>
            {exportProgress.finished ? (
              <div style={{ color: 'var(--success)' }}>✓ 所有数据已成功导出到文件</div>
            ) : exportProgress.cancelled ? (
              <div style={{ color: 'var(--error)' }}>导出已中断，目标文件中可能已包含部分导出数据</div>
            ) : (
              <>
                <div style={{ marginBottom: 12 }}>
                  正在导出表：<strong>{exportProgress.current}</strong>
                </div>
                {exportProgress.total > 1 ? (
                  <div style={{ marginBottom: 8 }}>
                    表进度：{exportProgress.done}/{exportProgress.total}
                    <div style={{ height: 6, background: 'var(--bg-inset)', borderRadius: 9999, marginTop: 6, overflow: 'hidden' }}>
                      <div style={{ height: '100%', background: 'var(--accent)', borderRadius: 9999, width: `${(exportProgress.done / exportProgress.total) * 100}%`, transition: 'width 0.3s' }} />
                    </div>
                  </div>
                ) : typeof exportProgress.totalRows === 'number' && exportProgress.totalRows >= 0 ? (
                  <div style={{ marginBottom: 8 }}>
                    导出进度：{exportProgress.totalRows === 0 ? 100 : Math.min(100, Math.round((exportProgress.rows / exportProgress.totalRows) * 100))}%
                    <div style={{ height: 6, background: 'var(--bg-inset)', borderRadius: 9999, marginTop: 6, overflow: 'hidden' }}>
                      <div style={{ height: '100%', background: 'var(--accent)', borderRadius: 9999, width: `${exportProgress.totalRows === 0 ? 100 : Math.min(100, Math.round((exportProgress.rows / exportProgress.totalRows) * 100))}%`, transition: 'width 0.3s' }} />
                    </div>
                  </div>
                ) : null}
                <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                  {exportProgress.total > 1
                    ? `当前表已导出 ${exportProgress.rows.toLocaleString()} 行数据，正在写入 SQL 文件...`
                    : `已导出 ${exportProgress.rows.toLocaleString()} 行数据...`}
                </div>
              </>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={!!noticeModal}
        title={noticeModal?.title || '提示'}
        width={460}
        onClose={() => setNoticeModal(null)}
        footer={<Button variant="primary" onClick={() => setNoticeModal(null)}>确定</Button>}
      >
        {noticeModal?.isError ? (
          <ErrorNotice error={noticeModal.message} fallbackTitle={noticeModal.title} />
        ) : (
          <div style={{ padding: '8px 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 13, maxHeight: 320, overflow: 'auto' }}>
            {noticeModal?.message}
          </div>
        )}
      </Modal>
    </>
  )
}
