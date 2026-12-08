import React, { useState, useEffect, useCallback, useRef, useLayoutEffect, useMemo } from 'react'
import {
  X,
  Terminal,
  Table2,
  SlidersHorizontal,
  Database,
  Activity,
  ArrowLeftRight,
  HardDriveDownload,
  Plus,
  Plug,
} from 'lucide-react'
import { useTabStore, Tab } from '../../stores/tab.store'
import { isTabDirty, registerTabCloseGuard } from '../../stores/tab-close-guard'
import { Modal, Button, Table } from '../../components/ui'
import { useConnectionStore } from '../../stores/connection.store'
import { useAppStore, OPEN_CONNECTION_MANAGER_EVENT } from '../../stores/app.store'
import { lazyPage } from '../../utils/lazy-page'
import { WindowControls } from './TitleBar'

const QueryEditor = lazyPage(() => import('../../pages/QueryEditor'))
const DataBrowser = lazyPage(() => import('../../pages/DataBrowser'))
const TableDesigner = lazyPage(() => import('../../pages/TableDesigner'))
const ObjectsBrowser = lazyPage(() => import('../../pages/ObjectsBrowser').then((module) => ({ default: module.ObjectsBrowser })))
const Performance = lazyPage(() => import('../../pages/Performance'))
const ImportExport = lazyPage(() => import('../../pages/ImportExport'))
const Backup = lazyPage(() => import('../../pages/Backup'))
const MAX_KEEP_ALIVE_BACKGROUND_TABS = 8
const TAB_CLOSE_ANIMATION_MS = 200
const MAX_ANIMATED_CLOSE_TABS = 6

const PageLoading = ({ label }: { label: string }) => (
  <div className="page-skeleton" aria-busy="true" aria-label={`${label}加载中`}>
    <div className="page-skeleton-toolbar">
      {[88, 64, 64, 120].map((w, i) => <span key={i} className="ui-table-skeleton-line" style={{ width: w }} />)}
    </div>
    <Table loading columns={[]} dataSource={[]} size="small" style={{ flex: 1, minHeight: 0 }} />
  </div>
)

const FALLBACK_QUERY = <PageLoading label="查询编辑器" />
const FALLBACK_DATA = <PageLoading label="数据浏览" />
const FALLBACK_DESIGN = <PageLoading label="表设计" />
const FALLBACK_OBJECTS = <PageLoading label="对象浏览" />
const FALLBACK_PERFORMANCE = <PageLoading label="性能工具" />
const FALLBACK_IMPORT_EXPORT = <PageLoading label="导入导出" />
const FALLBACK_BACKUP = <PageLoading label="备份" />

const TabContentPane = React.memo(({
  tabId,
  tabType,
  connectionId,
  database,
  isActive,
}: {
  tabId: string
  tabType: Tab['type']
  connectionId: string | null
  database: string | null
  isActive: boolean
}) => {
  let content: React.ReactNode = null
  switch (tabType) {
    case 'query':
      content = <QueryEditor tabId={tabId} fallback={FALLBACK_QUERY} />
      break
    case 'data':
      content = <DataBrowser tabId={tabId} fallback={FALLBACK_DATA} />
      break
    case 'design':
      content = <TableDesigner tabId={tabId} fallback={FALLBACK_DESIGN} />
      break
    case 'objects':
      content = !connectionId || !database
        ? <div style={{ padding: 20, color: 'var(--text-muted)' }}>无效的数据库连接</div>
        : <ObjectsBrowser connectionId={connectionId} database={database} fallback={FALLBACK_OBJECTS} />
      break
    case 'performance':
      content = <Performance active={isActive} fallback={FALLBACK_PERFORMANCE} />
      break
    case 'import-export':
      content = <ImportExport fallback={FALLBACK_IMPORT_EXPORT} />
      break
    case 'backup':
      content = <Backup fallback={FALLBACK_BACKUP} />
      break
  }

  return (
    <div
      style={{
        display: isActive ? 'flex' : 'none',
        flexDirection: 'column',
        height: '100%',
      }}
      className="tab-content-pane"
    >
      {content}
    </div>
  )
})

function Welcome() {
  const activeConnectionId = useConnectionStore((s) => s.activeConnectionId)
  const activeConnection = useConnectionStore((s) =>
    s.activeConnectionId ? s.connections.find((c) => c.id === s.activeConnectionId) : undefined
  )
  const selectedDatabase = useAppStore((s) => s.selectedDatabase)
  const addQueryTab = useTabStore((s) => s.addQueryTab)
  const addToolTab = useTabStore((s) => s.addToolTab)

  return (
    <div className="welcome">
      <div className="welcome-inner">
        <div className="welcome-head">
          <div className="welcome-mark">k</div>
          <div className="welcome-title">
            {activeConnection ? (selectedDatabase || activeConnection.name) : 'kMysql'}
          </div>
          <div className="welcome-desc">
            {activeConnection
              ? `已连接至 ${activeConnection.name}，在左侧选择数据表或直接开始查询。`
              : '轻量、克制的 MySQL 桌面工作台。先添加一个连接开始使用。'}
          </div>
        </div>

        {activeConnectionId ? (
          <div className="welcome-grid">
            <button
              type="button"
              className="welcome-card"
              onClick={() => addQueryTab(activeConnectionId, selectedDatabase || undefined)}
            >
              <span className="welcome-card-title"><Terminal size={14} strokeWidth={1.7} /> 新建查询</span>
              <span className="welcome-card-desc">编写并执行 SQL（Ctrl+N）</span>
            </button>
            <button
              type="button"
              className="welcome-card"
              onClick={() => addToolTab('import-export')}
            >
              <span className="welcome-card-title"><ArrowLeftRight size={14} strokeWidth={1.7} /> 导入导出</span>
              <span className="welcome-card-desc">SQL / CSV / JSON / Excel</span>
            </button>
            <button
              type="button"
              className="welcome-card"
              onClick={() => addToolTab('backup')}
            >
              <span className="welcome-card-title"><HardDriveDownload size={14} strokeWidth={1.7} /> 备份恢复</span>
              <span className="welcome-card-desc">一致性快照与定时备份</span>
            </button>
            <button
              type="button"
              className="welcome-card"
              onClick={() => window.dispatchEvent(new Event(OPEN_CONNECTION_MANAGER_EVENT))}
            >
              <span className="welcome-card-title"><Plug size={14} strokeWidth={1.7} /> 管理连接</span>
              <span className="welcome-card-desc">切换或配置数据库实例</span>
            </button>
          </div>
        ) : (
          <div className="welcome-actions">
            <Button
              variant="primary"
              icon={<Plug size={14} strokeWidth={1.7} />}
              onClick={() => window.dispatchEvent(new Event(OPEN_CONNECTION_MANAGER_EVENT))}
            >
              新建连接
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

const isAlwaysKeptAlive = (tab: Tab) => {
  if (tab.type === 'query') return Boolean(tab.isExecuting)
  if (tab.type === 'design') return Boolean(tab.isDirty)
  if (tab.type === 'data') return tab.isDirty
  return false
}

const isCacheManagedTab = (tab: Tab) => !isAlwaysKeptAlive(tab)

const TAB_ICONS: Record<string, React.ReactNode> = {
  query: <Terminal size={13} strokeWidth={1.7} />,
  data: <Table2 size={13} strokeWidth={1.7} />,
  design: <SlidersHorizontal size={13} strokeWidth={1.7} />,
  objects: <Database size={13} strokeWidth={1.7} />,
  performance: <Activity size={13} strokeWidth={1.7} />,
  'import-export': <ArrowLeftRight size={13} strokeWidth={1.7} />,
  backup: <HardDriveDownload size={13} strokeWidth={1.7} />,
}

export default function MainTabBar() {
  const tabs = useTabStore((s) => s.tabs)
  const activeTabId = useTabStore((s) => s.activeTabId)
  const setActiveTab = useTabStore((s) => s.setActiveTab)
  const removeTabsByIds = useTabStore((s) => s.removeTabsByIds)
  const [confirmCloseIds, setConfirmCloseIds] = useState<string[] | null>(null)
  const [mountedTabIds, setMountedTabIds] = useState<Set<string>>(() => new Set())
  const [closingTabIds, setClosingTabIds] = useState<Set<string>>(() => new Set())
  const tabBarRef = useRef<HTMLDivElement | null>(null)
  const indicatorRef = useRef<HTMLDivElement | null>(null)

  const [tabContextMenu, setTabContextMenu] = useState<{ x: number; y: number; tabId: string } | null>(null)
  const tabContextMenuRef = useRef<HTMLDivElement | null>(null)
  const lastUsedAtRef = useRef<Record<string, number>>({})

  const pendingResolveRef = useRef<((ok: boolean) => void) | null>(null)
  const tabLayoutSignature = useMemo(() => tabs.map((t) => `${t.id}:${t.title}`).join('|'), [tabs])

  const requestCloseTabs = useCallback(async (targetTabs: Tab[]) => {
    if (targetTabs.length === 0) return true
    const hasDirty = targetTabs.some(isTabDirty)
    if (!hasDirty) return true

    return new Promise<boolean>((resolve) => {
      setConfirmCloseIds(targetTabs.map((tab) => tab.id))
      pendingResolveRef.current = resolve
    })
  }, [])

  useEffect(() => {
    const unregister = registerTabCloseGuard(requestCloseTabs)
    return () => {
      unregister()
      if (pendingResolveRef.current) {
        pendingResolveRef.current(false)
        pendingResolveRef.current = null
      }
    }
  }, [requestCloseTabs])

  // 点击外部、滚动、或全局关闭事件时关闭右键菜单
  useEffect(() => {
    const isInsideContextMenu = (target: EventTarget | null): boolean => {
      if (!target || !(target instanceof Node)) return false
      return tabContextMenuRef.current?.contains(target) ?? false
    }

    const handlePointerDownCapture = (event: PointerEvent | MouseEvent) => {
      if (isInsideContextMenu(event.target)) return
      setTabContextMenu(null)
    }
    const handleScroll = () => setTabContextMenu(null)
    const handleGlobalClose = () => setTabContextMenu(null)

    window.addEventListener('pointerdown', handlePointerDownCapture, true)
    document.addEventListener('scroll', handleScroll, true)
    window.addEventListener('app:close-context-menus', handleGlobalClose as EventListener)

    return () => {
      window.removeEventListener('pointerdown', handlePointerDownCapture, true)
      document.removeEventListener('scroll', handleScroll, true)
      window.removeEventListener('app:close-context-menus', handleGlobalClose as EventListener)
    }
  }, [])

  // 溢出修正：避免菜单贴边/出屏（参考 ConnectionTree 的处理方式）
  useLayoutEffect(() => {
    if (!tabContextMenu || !tabContextMenuRef.current) return

    const menuEl = tabContextMenuRef.current
    const rect = menuEl.getBoundingClientRect()
    let nextX = tabContextMenu.x
    let nextY = tabContextMenu.y

    if (rect.right > window.innerWidth - 8) {
      nextX = Math.max(8, window.innerWidth - rect.width - 8)
    }
    if (rect.bottom > window.innerHeight - 8) {
      nextY = Math.max(8, window.innerHeight - rect.height - 8)
    }

    if (nextX !== tabContextMenu.x || nextY !== tabContextMenu.y) {
      setTabContextMenu({ ...tabContextMenu, x: nextX, y: nextY })
    }
  }, [tabContextMenu])

  const closeWithGuard = useCallback(async (targetTabs: Tab[]) => {
    if (targetTabs.length === 0) return
    const ok = await requestCloseTabs(targetTabs)
    if (!ok) return
    const ids = targetTabs.map((tab) => tab.id)
    if (ids.length > MAX_ANIMATED_CLOSE_TABS) {
      removeTabsByIds(ids)
      return
    }
    setClosingTabIds((prev) => new Set([...prev, ...ids]))
    window.setTimeout(() => {
      removeTabsByIds(ids)
      setClosingTabIds((prev) => {
        const next = new Set(prev)
        ids.forEach((id) => next.delete(id))
        return next
      })
    }, TAB_CLOSE_ANIMATION_MS)
  }, [removeTabsByIds, requestCloseTabs])

  useLayoutEffect(() => {
    const bar = tabBarRef.current
    const indicator = indicatorRef.current
    if (!bar || !indicator) return
    const activeEl = bar.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(activeTabId || '')}"]`)

    const place = () => {
      if (!activeEl || closingTabIds.has(activeTabId || '')) {
        indicator.style.opacity = '0'
        return
      }
      indicator.style.opacity = '1'
      indicator.style.width = `${activeEl.offsetWidth}px`
      indicator.style.transform = `translateX(${activeEl.offsetLeft}px)`
    }

    place()
    activeEl?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
    if (!activeEl) return
    const observer = new ResizeObserver(place)
    observer.observe(activeEl)
    return () => observer.disconnect()
  }, [activeTabId, tabLayoutSignature, closingTabIds])

  const getClosableTabs = useCallback((inputTabs: Tab[]) => {
    // objects tab / 固定 tab 永不可关闭
    return inputTabs.filter((t) => t.closable !== false && String(t.type) !== 'objects')
  }, [])

  useEffect(() => {
    const tabIds = new Set(tabs.map((tab) => tab.id))
    const activeTab = tabs.find((tab) => tab.id === activeTabId)
    const now = Date.now()

    for (const id of Object.keys(lastUsedAtRef.current)) {
      if (!tabIds.has(id)) {
        delete lastUsedAtRef.current[id]
      }
    }

    if (activeTabId) {
      lastUsedAtRef.current[activeTabId] = now
    }

    setMountedTabIds((prev) => {
      const next = new Set<string>()

      for (const tab of tabs) {
        if (tab.id === activeTabId || isAlwaysKeptAlive(tab)) {
          next.add(tab.id)
        }
      }

      for (const id of prev) {
        const tab = tabs.find((item) => item.id === id)
        if (!tab) continue
        if (tab.id === activeTabId || isAlwaysKeptAlive(tab) || isCacheManagedTab(tab)) {
          next.add(id)
        }
      }

      if (activeTab && isCacheManagedTab(activeTab)) {
        next.add(activeTab.id)
      }

      const managedBackgroundIds = Array.from(next)
        .filter((id) => id !== activeTabId)
        .filter((id) => {
          const tab = tabs.find((item) => item.id === id)
          return tab ? isCacheManagedTab(tab) : false
        })
        .sort((a, b) => (lastUsedAtRef.current[b] || 0) - (lastUsedAtRef.current[a] || 0))

      for (const id of managedBackgroundIds.slice(MAX_KEEP_ALIVE_BACKGROUND_TABS)) {
        next.delete(id)
      }

      if (next.size === prev.size && Array.from(next).every((id) => prev.has(id))) {
        return prev
      }
      return next
    })
  }, [tabs, activeTabId])

  const handleTabContextMenu = (e: React.MouseEvent, tab: Tab) => {
    e.preventDefault()
    e.stopPropagation()

    // 打开前，先广播关闭其他菜单（与 ConnectionTree 一致的全局约定）
    window.dispatchEvent(new Event('app:close-context-menus'))

    // 右键目标 tab：更符合预期，直接切换为 active
    setActiveTab(tab.id)

    setTabContextMenu({ x: e.clientX, y: e.clientY, tabId: tab.id })
  }

  const handleCloseCurrentFromMenu = async () => {
    if (!tabContextMenu) return
    const target = tabs.find((t) => t.id === tabContextMenu.tabId)
    setTabContextMenu(null)
    if (!target) return
    const closable = getClosableTabs([target])
    if (closable.length === 0) return
    await closeWithGuard(closable)
  }

  const handleCloseOthersFromMenu = async () => {
    if (!tabContextMenu) return
    const targetId = tabContextMenu.tabId
    setTabContextMenu(null)

    const otherTabs = tabs.filter((t) => t.id !== targetId)
    const toClose = getClosableTabs(otherTabs)
    await closeWithGuard(toClose)
  }

  const handleCloseAllFromMenu = async () => {
    setTabContextMenu(null)
    const toClose = getClosableTabs(tabs)
    await closeWithGuard(toClose)
  }

  const handleClose = (e: React.MouseEvent, id: string) => {
    e.stopPropagation()
    const tab = tabs.find((t) => t.id === id)
    if (!tab) return
    void closeWithGuard([tab])
  }

  const handleCancelClose = () => {
    setConfirmCloseIds(null)
    pendingResolveRef.current?.(false)
    pendingResolveRef.current = null
  }

  const handleConfirmClose = () => {
    setConfirmCloseIds(null)
    pendingResolveRef.current?.(true)
    pendingResolveRef.current = null
  }

  const activeConnectionId = useConnectionStore((s) => s.activeConnectionId)

  if (tabs.length === 0) {
    return (
      <div className="workspace-shell">
        <div className="workspace-topbar">
          <div className="main-tab-drag" />
          <WindowControls />
        </div>
        <div className="workspace-canvas">
          <Welcome />
        </div>
      </div>
    )
  }

  return (
    <div className="workspace-shell">
      {/* 极简悬浮标签栏 + 窗口控制融合顶栏 */}
      <div className="workspace-topbar">
        <div className="main-tab-bar" ref={tabBarRef}>
          {tabs.map((tab) => (
            <div
              key={tab.id}
              data-tab-id={tab.id}
              className={`main-tab ${tab.id === activeTabId ? 'active' : ''} ${closingTabIds.has(tab.id) ? 'closing' : ''}`}
              onClick={() => setActiveTab(tab.id)}
              onContextMenu={(e) => handleTabContextMenu(e, tab)}
            >
              <span className="main-tab-icon">{TAB_ICONS[tab.type]}</span>
              <span className="main-tab-title">{tab.title}</span>
              {tab.type === 'design' && (
                tab.isDirty
                  ? <span className="main-tab-dirty main-tab-dirty-pulse" style={{ color: 'var(--warning)' }}>●</span>
                  : tab.isSaved
                    ? <span className="main-tab-dirty" style={{ color: 'var(--success)' }}>●</span>
                    : null
              )}
              {tab.type === 'query' && isTabDirty(tab) && <span className="main-tab-dirty main-tab-dirty-pulse" style={{ color: 'var(--warning)' }}>●</span>}
              {tab.type === 'data' && tab.isDirty && <span className="main-tab-dirty main-tab-dirty-pulse" style={{ color: 'var(--warning)' }}>●</span>}
              {tab.closable !== false && (
                <button className="main-tab-close" onClick={(e) => handleClose(e, tab.id)}>
                  <X size={11.5} strokeWidth={1.8} />
                </button>
              )}
            </div>
          ))}
          {activeConnectionId && (
            <button
              type="button"
              className="main-tab-add"
              title="新建查询 (Ctrl+N)"
              onClick={() => {
                const selectedDatabase = useAppStore.getState().selectedDatabase
                useTabStore.getState().addQueryTab(activeConnectionId, selectedDatabase || undefined)
              }}
            >
              <Plus size={13.5} strokeWidth={1.75} />
            </button>
          )}
          <div className="main-tab-indicator" ref={indicatorRef} />
        </div>
        <div className="main-tab-drag" />
        <WindowControls />
      </div>
      {/* 悬浮圆角主画布 — 缓存活跃与保活 tab */}
      <div className="workspace-canvas">
        {tabs.filter((tab) => tab.id === activeTabId || mountedTabIds.has(tab.id)).map((tab) => (
          <TabContentPane
            key={tab.id}
            tabId={tab.id}
            tabType={tab.type}
            connectionId={tab.connectionId}
            database={tab.database}
            isActive={tab.id === activeTabId}
          />
        ))}
      </div>
      {/* Tab 右键菜单 */}
      {tabContextMenu && (
        <div
          ref={tabContextMenuRef}
          className="context-menu"
          style={{ left: tabContextMenu.x, top: tabContextMenu.y }}
          onClick={() => setTabContextMenu(null)}
        >
          {(() => {
            const target = tabs.find((t) => t.id === tabContextMenu.tabId)
            const canCloseCurrent = !!target && getClosableTabs([target]).length > 0
            return (
              <>
                <div
                  className="context-menu-item"
                  style={canCloseCurrent ? undefined : { opacity: 0.5, pointerEvents: 'none' }}
                  onClick={(e) => {
                    if (!canCloseCurrent) {
                      e.stopPropagation()
                      return
                    }
                    void handleCloseCurrentFromMenu()
                  }}
                >
                  关闭当前
                </div>
                <div className="context-menu-divider" />
                <div
                  className="context-menu-item"
                  onClick={() => {
                    void handleCloseOthersFromMenu()
                  }}
                >
                  关闭其他
                </div>
                <div
                  className="context-menu-item"
                  onClick={() => {
                    void handleCloseAllFromMenu()
                  }}
                >
                  关闭所有
                </div>
              </>
            )
          })()}
        </div>
      )}

      {/* 关闭确认弹窗 */}
      <Modal
        open={!!confirmCloseIds}
        title="关闭标签页"
        width={400}
        onClose={handleCancelClose}
        footer={
          <>
            <Button variant="default" onClick={handleCancelClose}>取消</Button>
            <Button variant="primary" onClick={handleConfirmClose} style={{ background: 'var(--warning)' }}>
              不保存并关闭
            </Button>
          </>
        }
      >
        <div style={{ padding: '8px 0' }}>
          <p>{confirmCloseIds && confirmCloseIds.length > 1 ? '存在未保存的标签页，确定要不保存并关闭这些标签页吗？' : '当前标签页有未保存的内容，确定要关闭吗？'}</p>
        </div>
      </Modal>
    </div>
  )
}
