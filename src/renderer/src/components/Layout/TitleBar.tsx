import { useState, useEffect } from 'react'
import { Settings, Minus, Square, Copy, X } from 'lucide-react'
import { Modal, Button } from '../ui'
import { api } from '../../utils/ipc'
import SettingsModal from '../SettingsModal'
import AppUpdater from '../AppUpdater'

export function WindowControls() {
  const [maximized, setMaximized] = useState(false)
  const [showClose, setShowClose] = useState(false)
  const [remember, setRemember] = useState(false)
  const [showSettings, setShowSettings] = useState(false)

  useEffect(() => {
    api.win.isMaximized().then(setMaximized)
    const unsub = api.win.onMaximized(setMaximized)
    return unsub
  }, [])

  const handleClose = async () => {
    const saved = localStorage.getItem('closeAction')
    if (saved) {
      if (saved === 'minimize') api.win.hideToTray()
      else api.win.quit()
      return
    }
    setShowClose(true)
  }

  const doClose = (action: 'minimize' | 'quit') => {
    if (remember) localStorage.setItem('closeAction', action)
    setShowClose(false)
    setRemember(false)
    if (action === 'minimize') api.win.hideToTray()
    else api.win.quit()
  }

  return (
    <>
      <div className="title-bar-controls">
        <AppUpdater />
        <button className="title-btn" onClick={() => setShowSettings(true)} title="设置">
          <Settings size={13.5} strokeWidth={1.65} />
        </button>
        <button className="title-btn" onClick={() => api.win.minimize()} title="最小化">
          <Minus size={13} strokeWidth={1.65} />
        </button>
        <button className="title-btn" onClick={() => api.win.maximize()} title={maximized ? '还原' : '最大化'}>
          {maximized ? <Copy size={11.5} strokeWidth={1.65} /> : <Square size={11.5} strokeWidth={1.65} />}
        </button>
        <button className="title-btn title-btn-close" onClick={handleClose} title="关闭">
          <X size={13.5} strokeWidth={1.65} />
        </button>
      </div>

      <Modal open={showClose} title="关闭窗口" width={380} onClose={() => setShowClose(false)} footer={null}>
        <div style={{ padding: '8px 0' }}>
          <p style={{ marginBottom: 16 }}>您希望点击关闭按钮时执行什么操作？</p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginBottom: 12 }}>
            <Button variant="default" onClick={() => doClose('minimize')}>最小化到托盘</Button>
            <Button variant="danger" onClick={() => doClose('quit')}>退出程序</Button>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-muted)', cursor: 'pointer' }}>
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            记住我的选择
          </label>
        </div>
      </Modal>

      <SettingsModal open={showSettings} onClose={() => setShowSettings(false)} />
    </>
  )
}

export default function TitleBar() {
  return (
    <div className="title-bar">
      <div className="title-bar-drag" />
      <WindowControls />
    </div>
  )
}
