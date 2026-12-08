import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DateTimePicker } from '../../components/ui'

// duck typing 检测 Date（IPC序列化后 instanceof 可能失效）
export const isDateValue = (val: unknown): val is Date =>
  val !== null && val !== undefined && typeof (val as any).getTime === 'function'

const pad2 = (n: number) => n.toString().padStart(2, '0')

const fmtDate = (d: Date) =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`

const fmtDT = (d: Date) =>
  `${fmtDate(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`

const MAX_CELL_DISPLAY_LENGTH = 500

export const isBinaryValue = (val: unknown): val is Uint8Array =>
  val instanceof Uint8Array || (typeof val === 'object' && val !== null && (val as { type?: string }).type === 'Buffer' && Array.isArray((val as { data?: unknown }).data))

export const binaryLength = (val: Uint8Array | { data: unknown[] }) => (val instanceof Uint8Array ? val.length : val.data.length)

export const fmtValue = (val: unknown, isDateOnly = false): string => {
  if (val === null || val === undefined) return ''
  if (typeof val === 'bigint') return val.toString()
  if (isBinaryValue(val)) return `(BLOB ${binaryLength(val as Uint8Array).toLocaleString()} 字节)`
  if (typeof val === 'object' && !isDateValue(val)) {
    try {
      return JSON.stringify(val)
    } catch {
      return String(val)
    }
  }
  if (typeof val === 'string') {
    if (/^\d{4}-\d{2}-\d{2}/.test(val)) return val
  }
  if (isDateValue(val)) return isDateOnly ? fmtDate(val) : fmtDT(val)
  const s = String(val)
  if (/^[A-Z][a-z]{2}\s[A-Z][a-z]{2}\s\d/.test(s)) {
    const d = new Date(s)
    if (!isNaN(d.getTime())) return isDateOnly ? fmtDate(d) : fmtDT(d)
  }
  return s
}

const cellStyle: React.CSSProperties = {
  cursor: 'text',
  display: 'block',
  minHeight: 22,
  margin: '-3px -6px',
  padding: '3px 6px',
  borderRadius: 5,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  transition: 'background-color 0.12s ease, box-shadow 0.12s ease',
}
const cellStyleSelected: React.CSSProperties = {
  ...cellStyle,
  background: 'var(--cell-selected-bg)',
  boxShadow: 'var(--cell-selected-ring)',
}
const cellStyleUpdated: React.CSSProperties = {
  ...cellStyle,
  background: 'color-mix(in srgb, var(--warning) 10%, transparent)',
  boxShadow: 'inset 2px 0 0 var(--warning)',
  animation: 'cell-flash 900ms var(--ease-out)',
}
const cellStyleSelectedUpdated: React.CSSProperties = {
  ...cellStyleSelected,
  background: 'color-mix(in srgb, var(--warning) 13%, transparent)',
  boxShadow: 'inset 2px 0 0 var(--warning), var(--cell-selected-ring)',
}
const nullStyle: React.CSSProperties = {
  color: 'var(--text-muted)',
  opacity: 0.55,
  fontStyle: 'italic',
  fontSize: 12,
  fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
}
const editingCellStyle: React.CSSProperties = {
  fontSize: 12, color: 'var(--text-primary)', margin: '-3px -6px', padding: '1px 2px', minHeight: 22,
}
const editInputStyle: React.CSSProperties = {
  width: '100%', padding: '2px 6px', border: '1px solid var(--border-focus)',
  boxShadow: 'var(--focus-ring)',
  borderRadius: 5, background: 'var(--bg-base)', color: 'var(--text-primary)', fontSize: 12,
  outline: 'none', fontFamily: 'Consolas, Monaco, monospace',
}
const placeholderStyle: React.CSSProperties = { color: 'var(--text-muted)' }

const isTypingTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && Boolean(target.closest('input, textarea, select, [contenteditable="true"], .monaco-editor'))

export interface EditableCellProps {
  value: unknown
  colType?: string
  cellDomId: string
  isSelected: boolean
  isFocused: boolean
  isRecentlyUpdated: boolean
  onSelect: (shiftKey: boolean) => void
  onSave: (newValue: unknown) => void
  onDirtyChange: (isDirty: boolean) => void
  onContextMenu: (e: React.MouseEvent) => void
}

// 可编辑单元格 - Navicat 风格
export const EditableCell: React.FC<EditableCellProps> = React.memo(({
  value,
  colType = '',
  cellDomId,
  isSelected,
  isFocused,
  isRecentlyUpdated,
  onSelect,
  onSave,
  onDirtyChange,
  onContextMenu,
}) => {
  const [editing, setEditing] = useState(false)
  const lowerType = colType.toLowerCase()
  const mysqlTypeCode = Number(lowerType)
  const isMysqlDateCode = Number.isFinite(mysqlTypeCode) && [7, 10, 12].includes(mysqlTypeCode)
  const isDateOnly = lowerType === 'date' || lowerType === '10'
  const isDT = isDateOnly || isMysqlDateCode || lowerType.includes('datetime') || lowerType.includes('timestamp')
  const [inputValue, setInputValue] = useState('')
  const initialInputRef = useRef('')
  const [anchorRect, setAnchorRect] = useState<{ left: number; right: number; top: number; bottom: number } | null>(null)
  const cellRef = useRef<HTMLDivElement>(null)

  // 用 ref 持有最新回调，避免自定义 memo 比较忽略函数 prop 时产生闭包过期
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect
  const onSaveRef = useRef(onSave)
  onSaveRef.current = onSave
  const onDirtyChangeRef = useRef(onDirtyChange)
  onDirtyChangeRef.current = onDirtyChange
  const onContextMenuRef = useRef(onContextMenu)
  onContextMenuRef.current = onContextMenu

  const displayValue = useMemo(() => fmtValue(value, isDateOnly), [value, isDateOnly])
  const isBinary = isBinaryValue(value)
  const shownValue = displayValue.length > MAX_CELL_DISPLAY_LENGTH ? `${displayValue.slice(0, MAX_CELL_DISPLAY_LENGTH)}…` : displayValue

  const enterEditing = useCallback(() => {
    if (isBinary) return
    window.dispatchEvent(new Event('app:close-context-menus'))
    if (cellRef.current) {
      const r = cellRef.current.getBoundingClientRect()
      setAnchorRect({ left: r.left, right: r.right, top: r.top, bottom: r.bottom })
    }
    setEditing(true)
  }, [isBinary])

  const isInputChanged = useCallback((val: string) => {
    if (val === initialInputRef.current) return false
    if (value === null && val === '') return false
    return val !== displayValue
  }, [value, displayValue])

  const commitText = useCallback((val: string) => {
    if (isInputChanged(val)) onSaveRef.current(val)
    onDirtyChangeRef.current(false)
    setEditing(false)
  }, [isInputChanged])

  const commitDatePicker = useCallback((val: string) => {
    if (val !== displayValue) {
      onSaveRef.current(val)
    }
    onDirtyChangeRef.current(false)
    setEditing(false)
  }, [displayValue])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); commitText(inputValue) }
    if (e.key === 'Escape') {
      onDirtyChangeRef.current(false)
      setEditing(false)
    }
  }

  useEffect(() => {
    if (!editing) {
      onDirtyChangeRef.current(false)
      return
    }
    onDirtyChangeRef.current(isInputChanged(inputValue))
  }, [editing, inputValue, isInputChanged])

  // 选中状态下，按键直接输入（替换值）— 仅 focused 单元格
  useEffect(() => {
    if (!isFocused || editing) return
    const handler = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (isTypingTarget(e.target) || isTypingTarget(document.activeElement)) return
      if (cellRef.current && cellRef.current.offsetParent === null) return
      if (isBinary && e.key !== 'Delete') return
      if (document.querySelector('.ui-modal-overlay')) return
      if (e.key.length === 1) {
        e.preventDefault()
        enterEditing()
        initialInputRef.current = isDT ? '' : (value === null ? '' : displayValue)
        setInputValue(isDT ? '' : e.key)
      } else if (e.key === 'F2' || e.key === 'Enter') {
        e.preventDefault()
        enterEditing()
        initialInputRef.current = isDT ? displayValue : (value === null ? '' : displayValue)
        setInputValue(initialInputRef.current)
      } else if (e.key === 'Delete') {
        e.preventDefault()
        onSaveRef.current(null)
      }
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [isFocused, editing, value, isDT, isBinary, displayValue, enterEditing])

  if (editing) {
    if (isDT) {
      return (
        <div ref={cellRef} style={editingCellStyle}>
          {displayValue || <span style={placeholderStyle}>选择日期...</span>}
          <DateTimePicker
            value={displayValue || undefined}
            dateOnly={isDateOnly}
            anchorRect={anchorRect || undefined}
            onConfirm={commitDatePicker}
            onCancel={() => {
              onDirtyChangeRef.current(false)
              setEditing(false)
            }}
          />
        </div>
      )
    }
    return (
      <input
        type="text"
        autoFocus
        value={inputValue}
        onChange={(e) => setInputValue(e.target.value)}
        onBlur={() => commitText(inputValue)}
        onKeyDown={handleKeyDown}
        style={editInputStyle}
      />
    )
  }

  const displayStyle = isSelected
    ? (isRecentlyUpdated ? cellStyleSelectedUpdated : cellStyleSelected)
    : (isRecentlyUpdated ? cellStyleUpdated : cellStyle)

  return (
    <div
      ref={cellRef}
      data-cell-id={cellDomId}
      onClick={(e) => { e.stopPropagation(); onSelectRef.current(e.shiftKey) }}
      onDoubleClick={() => {
        window.dispatchEvent(new Event('app:close-context-menus'))
        enterEditing()
        initialInputRef.current = isDT ? displayValue : (value === null ? '' : displayValue)
        setInputValue(initialInputRef.current)
      }}
      onContextMenu={(e) => onContextMenuRef.current(e)}
      style={displayStyle}
    >
      {value === null ? <span style={nullStyle}>null</span> : shownValue}
    </div>
  )
}, (prev, next) =>
  prev.value === next.value &&
  prev.cellDomId === next.cellDomId &&
  prev.isSelected === next.isSelected &&
  prev.isFocused === next.isFocused &&
  prev.colType === next.colType &&
  prev.isRecentlyUpdated === next.isRecentlyUpdated
)
