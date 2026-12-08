import { useEffect, useState } from 'react'
import { Modal, Button, toast } from './ui'
import { formatErrorSummary } from '../utils/error-info'
import { SunOutlined, MoonOutlined, LaptopOutlined, ExportOutlined, ImportOutlined } from '@ant-design/icons'
import { useAppStore } from '../stores/app.store'
import { useConnectionStore } from '../stores/connection.store'
import { api } from '../utils/ipc'
import {
  TABLE_ROWS_PER_PAGE_DEFAULT,
  TABLE_ROWS_PER_PAGE_MAX,
  TABLE_ROWS_PER_PAGE_MIN,
  normalizePaginationMode,
  normalizeTableRowsPerPage,
  type PaginationMode,
} from '../../../shared/constants'

const ACCENT_COLORS = [
  { label: '极简黑白', value: '' },
  { label: '钴蓝', value: '#2563eb' },
  { label: '靛蓝', value: '#5b5bd6' },
  { label: '紫色', value: '#8b5cf6' },
  { label: '翠绿', value: '#10b981' },
  { label: '暖橙', value: '#f97316' },
  { label: '玫粉', value: '#ec4899' },
  { label: '青色', value: '#06b6d4' },
  { label: '红色', value: '#ef4444' },
]

const PAGINATION_MODE_OPTIONS: { value: PaginationMode; label: string; desc: string }[] = [
  { value: 'auto', label: '自动', desc: '按条件自动切换游标/偏移分页' },
  { value: 'cursor', label: '游标', desc: '优先游标分页；条件不足时回退偏移分页' },
  { value: 'offset', label: '偏移', desc: '固定使用偏移分页，支持页码跳转' },
]

interface Props {
  open: boolean
  onClose: () => void
}

export default function SettingsModal({ open, onClose }: Props) {
  const themeMode = useAppStore((s) => s.themeMode)
  const setThemeMode = useAppStore((s) => s.setThemeMode)
  const accentColor = useAppStore((s) => s.accentColor)
  const setAccentColor = useAppStore((s) => s.setAccentColor)
  const rowsPerPage = useAppStore((s) => s.rowsPerPage)
  const setRowsPerPage = useAppStore((s) => s.setRowsPerPage)
  const paginationMode = useAppStore((s) => s.paginationMode)
  const setPaginationMode = useAppStore((s) => s.setPaginationMode)
  const [rowsPerPageInput, setRowsPerPageInput] = useState(String(rowsPerPage))

  useEffect(() => {
    if (open) {
      setRowsPerPageInput(String(rowsPerPage))
    }
  }, [open, rowsPerPage])

  const applyRowsPerPage = async (raw: string) => {
    const normalized = normalizeTableRowsPerPage(raw)
    setRowsPerPageInput(String(normalized))

    if (normalized !== Number(raw)) {
      toast.warning(`每页行数已自动修正为 ${normalized}（允许范围 ${TABLE_ROWS_PER_PAGE_MIN}-${TABLE_ROWS_PER_PAGE_MAX}）`)
    }

    try {
      await setRowsPerPage(normalized)
      if (normalized === Number(raw)) {
        toast.success('每页行数已保存')
      }
    } catch (e: any) {
      toast.error(formatErrorSummary(e, '每页行数保存失败'))
    }
  }

  const handleExport = async () => {
    const filePath = await api.dialog.saveFile({
      defaultPath: 'mysql-tool-config.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    if (!filePath) return
    try {
      const connections = await api.connection.list()
      const remarks = await api.store.getSettings('db-remarks')
      const data = {
        version: 1,
        connections,
        remarks: remarks ? JSON.parse(remarks) : {},
        themeMode,
        accentColor,
        rowsPerPage,
        paginationMode,
      }
      await api.dialog.writeFile(filePath, JSON.stringify(data, null, 2))
      toast.success('导出成功')
    } catch (e: any) {
      toast.error(formatErrorSummary(e, '导出失败'))
    }
  }

  const handleImport = async () => {
    const filePath = await api.dialog.openFile({
      filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    if (!filePath) return
    try {
      const raw = await api.dialog.readFile(filePath)
      const data = JSON.parse(raw)
      if (data.connections?.length) {
        for (const conn of data.connections) {
          await api.connection.save(conn)
        }
      }
      if (data.remarks && Object.keys(data.remarks).length) {
        await api.store.saveSettings('db-remarks', JSON.stringify(data.remarks))
      }
      if (data.themeMode) setThemeMode(data.themeMode)
      if (data.accentColor !== undefined) setAccentColor(data.accentColor)
      if (data.rowsPerPage !== undefined) {
        await setRowsPerPage(normalizeTableRowsPerPage(data.rowsPerPage))
      }
      if (data.paginationMode !== undefined) {
        await setPaginationMode(normalizePaginationMode(data.paginationMode))
      }
      await useConnectionStore.getState().loadConnections()
      toast.success(`导入成功，共 ${data.connections?.length || 0} 个连接`)
    } catch (e: any) {
      toast.error(formatErrorSummary(e, '导入失败'))
    }
  }

  return (
    <Modal open={open} title="设置" width={480} onClose={onClose} footer={
      <Button variant="default" onClick={onClose}>关闭</Button>
    }>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
        {/* 主题模式 */}
        <div>
          <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 8 }}>主题模式</div>
          <div style={{ display: 'flex', gap: 8 }}>
            {([['light', '浅色', <SunOutlined />], ['system', '跟随系统', <LaptopOutlined />], ['dark', '深色', <MoonOutlined />]] as const).map(([mode, label, icon]) => (
              <button key={mode} onClick={() => setThemeMode(mode)} style={{
                flex: 1, padding: '8px 0', border: `1px solid ${themeMode === mode ? 'var(--accent)' : 'var(--border)'}`,
                borderRadius: 6, background: themeMode === mode ? 'var(--accent-bg)' : 'transparent',
                color: themeMode === mode ? 'var(--accent)' : 'var(--text-secondary)', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, fontSize: 13,
              }}>{icon} {label}</button>
            ))}
          </div>
        </div>

        {/* 主题色 */}
        <div>
          <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 8 }}>主题色</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {ACCENT_COLORS.map((c) => (
              <button key={c.label} onClick={() => setAccentColor(c.value)} title={c.label} style={{
                width: 32, height: 32, borderRadius: '50%', border: `2px solid ${(accentColor || '') === c.value ? 'var(--text-primary)' : 'var(--border)'}`,
                background: c.value || 'linear-gradient(135deg, #111114 50%, #f4f4f6 50%)', cursor: 'pointer', transition: 'transform var(--dur-base) var(--ease-spring), border-color var(--transition)',
              }} />
            ))}
          </div>
        </div>

        {/* 每页行数设置 */}
        <div>
          <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 8 }}>数据表每页展示行数</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="number"
              min={TABLE_ROWS_PER_PAGE_MIN}
              max={TABLE_ROWS_PER_PAGE_MAX}
              step={1}
              value={rowsPerPageInput}
              onChange={(e) => setRowsPerPageInput(e.target.value)}
              onBlur={() => applyRowsPerPage(rowsPerPageInput)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  void applyRowsPerPage(rowsPerPageInput)
                }
              }}
              style={{
                width: 140,
                height: 32,
                borderRadius: 6,
                border: '1px solid var(--border)',
                background: 'var(--bg-card)',
                color: 'var(--text-primary)',
                padding: '0 10px',
                outline: 'none',
              }}
            />
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              默认 {TABLE_ROWS_PER_PAGE_DEFAULT}，范围 {TABLE_ROWS_PER_PAGE_MIN}-{TABLE_ROWS_PER_PAGE_MAX}
            </span>
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 6 }}>
            建议不要长期设置过大，避免渲染卡顿。
          </div>
        </div>

        {/* 分页模式设置 */}
        <div>
          <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 8 }}>分页模式</div>
          <div style={{ display: 'flex', gap: 8 }}>
            {PAGINATION_MODE_OPTIONS.map((option) => (
              <button
                key={option.value}
                onClick={() => void setPaginationMode(option.value)}
                style={{
                  flex: 1,
                  padding: '8px 0',
                  border: `1px solid ${paginationMode === option.value ? 'var(--accent)' : 'var(--border)'}`,
                  borderRadius: 6,
                  background: paginationMode === option.value ? 'var(--accent-bg)' : 'transparent',
                  color: paginationMode === option.value ? 'var(--accent)' : 'var(--text-secondary)',
                  cursor: 'pointer',
                  fontSize: 13,
                }}
                title={option.desc}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 6 }}>
            自动模式会按条件自动切换：满足主键且无排序时使用游标分页，否则使用偏移分页。
          </div>
        </div>

        {/* 导入导出 */}
        <div>
          <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 8 }}>配置迁移</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button variant="default" onClick={handleExport} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <ExportOutlined /> 导出配置
            </Button>
            <Button variant="default" onClick={handleImport} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <ImportOutlined /> 导入配置
            </Button>
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 6 }}>导出/导入连接信息、数据库备注、主题设置（不包含密码，导入后需重新填写）</div>
        </div>
      </div>
    </Modal>
  )
}
