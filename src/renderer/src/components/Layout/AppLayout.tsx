import { useEffect, useRef, useState } from 'react'
import { PanelGroup, Panel, PanelResizeHandle, type ImperativePanelHandle } from 'react-resizable-panels'
import {
  PanelLeftOpen,
  Activity,
  ArrowLeftRight,
  HardDriveDownload,
  Plus,
} from 'lucide-react'
import { Tooltip } from '../ui'
import Sidebar from './Sidebar'
import StatusBar from './StatusBar'
import MainTabBar from './MainTabBar'
import { useAppStore } from '../../stores/app.store'
import { useTabStore } from '../../stores/tab.store'
import { useConnectionStore } from '../../stores/connection.store'

const SIDEBAR_ANIMATION_MS = 320
const BOOT_ANIMATION_MS = 700

export default function AppLayout() {
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed)
  const toggleSidebar = useAppStore((s) => s.toggleSidebar)
  const activeConnectionId = useConnectionStore((s) => s.activeConnectionId)
  const sidebarPanelRef = useRef<ImperativePanelHandle>(null)
  const [sidebarAnimating, setSidebarAnimating] = useState(false)
  const [lockedSidebarWidth, setLockedSidebarWidth] = useState<number | null>(null)
  const sidebarContentRef = useRef<HTMLDivElement>(null)
  const lastSidebarWidthRef = useRef(248)
  const [booting, setBooting] = useState(true)

  useEffect(() => {
    const timer = window.setTimeout(() => setBooting(false), BOOT_ANIMATION_MS)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'n') return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      const connId = useConnectionStore.getState().activeConnectionId
      if (!connId) return
      event.preventDefault()
      const selectedDatabase = useAppStore.getState().selectedDatabase
      useTabStore.getState().addQueryTab(connId, selectedDatabase || undefined)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    const panel = sidebarPanelRef.current
    if (!panel || panel.isCollapsed() === sidebarCollapsed) return
    const currentWidth = sidebarContentRef.current?.parentElement?.offsetWidth ?? 0
    if (sidebarCollapsed && currentWidth > 0) lastSidebarWidthRef.current = currentWidth
    setLockedSidebarWidth(lastSidebarWidthRef.current)
    setSidebarAnimating(true)
    if (sidebarCollapsed) panel.collapse()
    else panel.expand()
    const timer = window.setTimeout(() => {
      setSidebarAnimating(false)
      setLockedSidebarWidth(null)
    }, SIDEBAR_ANIMATION_MS)
    return () => window.clearTimeout(timer)
  }, [sidebarCollapsed])

  const syncSidebarCollapsed = (collapsed: boolean) => {
    if (useAppStore.getState().sidebarCollapsed !== collapsed) {
      useAppStore.setState({ sidebarCollapsed: collapsed })
    }
  }

  const handleNewQuery = () => {
    const selectedDatabase = useAppStore.getState().selectedDatabase
    useTabStore.getState().addQueryTab(activeConnectionId || undefined, selectedDatabase || undefined)
  }

  return (
    <div className={`app-layout ${booting ? 'app-boot' : ''}`}>
      <div className={`app-body ${sidebarAnimating ? 'sidebar-animating' : ''}`}>
        {sidebarCollapsed && (
          <div className="sidebar-collapsed">
            <Tooltip title="展开侧边栏" placement="right">
              <button className="sidebar-collapsed-btn" onClick={toggleSidebar}>
                <PanelLeftOpen size={15} strokeWidth={1.65} />
              </button>
            </Tooltip>
            {activeConnectionId && (
              <Tooltip title="新建查询 (Ctrl+N)" placement="right">
                <button className="sidebar-collapsed-btn" onClick={handleNewQuery}>
                  <Plus size={15} strokeWidth={1.65} />
                </button>
              </Tooltip>
            )}
            <div style={{ flex: 1 }} />
            <Tooltip title="导入导出" placement="right">
              <button className="sidebar-collapsed-btn" onClick={() => useTabStore.getState().addToolTab('import-export')}>
                <ArrowLeftRight size={15} strokeWidth={1.65} />
              </button>
            </Tooltip>
            <Tooltip title="备份恢复" placement="right">
              <button className="sidebar-collapsed-btn" onClick={() => useTabStore.getState().addToolTab('backup')}>
                <HardDriveDownload size={15} strokeWidth={1.65} />
              </button>
            </Tooltip>
            <Tooltip title="性能监控" placement="right">
              <button className="sidebar-collapsed-btn" onClick={() => useTabStore.getState().addToolTab('performance')}>
                <Activity size={15} strokeWidth={1.65} />
              </button>
            </Tooltip>
          </div>
        )}

        <PanelGroup direction="horizontal">
          <Panel
            ref={sidebarPanelRef}
            defaultSize={19}
            minSize={14}
            maxSize={30}
            collapsible
            collapsedSize={0}
            onCollapse={() => syncSidebarCollapsed(true)}
            onExpand={() => syncSidebarCollapsed(false)}
            id="sidebar"
            order={1}
            style={{ overflow: 'hidden' }}
          >
            <div ref={sidebarContentRef} style={{ width: lockedSidebarWidth ?? '100%', height: '100%' }}>
              <Sidebar />
            </div>
          </Panel>
          <PanelResizeHandle className="resize-handle" disabled={sidebarCollapsed} style={sidebarCollapsed ? { width: 0 } : undefined} />
          <Panel id="content" order={2}>
            <div className="content-area">
              <MainTabBar />
            </div>
          </Panel>
        </PanelGroup>
      </div>
      <StatusBar />
    </div>
  )
}
