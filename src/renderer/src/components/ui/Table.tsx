import './ui.css'
import { useState, useRef, useCallback, useEffect, useMemo } from 'react'

interface Column<T> {
  key?: string
  title: React.ReactNode
  dataIndex?: string
  width?: number | string
  render?: (value: any, record: T, index: number) => React.ReactNode
  sorter?: boolean | ((a: T, b: T) => number)
  ellipsis?: boolean
  resizable?: boolean
  align?: 'left' | 'center' | 'right'
}

interface TableVirtualConfig {
  enabled: boolean
  rowHeight: number
  overscan?: number
  threshold?: number
}

interface TableProps<T> {
  columns: Column<T>[]
  dataSource: T[]
  rowKey?: string | ((record: T, index: number) => string)
  loading?: boolean
  size?: 'small' | 'medium' | 'large'
  onRow?: (record: T, index: number) => React.HTMLAttributes<HTMLTableRowElement>
  className?: string
  style?: React.CSSProperties
  scroll?: { x?: number | string; y?: number | string }
  pagination?: false | { page: number; pageSize: number; total: number; onChange: (page: number) => void }
  resizable?: boolean
  virtual?: TableVirtualConfig
}

const SKELETON_ROWS = 12
const SKELETON_FALLBACK_COLUMNS = 6
const SKELETON_HEADER_WIDTHS = [56, 84, 64, 96, 72, 60]
const SKELETON_CELL_WIDTHS = [72, 48, 86, 60, 38, 78, 54, 66]

const isNarrowColumn = (col?: { width?: number | string }) => typeof col?.width === 'number' && col.width < 60

export function Table<T extends Record<string, any>>({
  columns,
  dataSource,
  rowKey = 'id',
  loading,
  size = 'medium',
  onRow,
  className = '',
  style,
  scroll,
  pagination,
  resizable = false,
  virtual,
}: TableProps<T>) {
  const [colWidths, setColWidths] = useState<Record<string, number>>({})
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(0)
  const resizing = useRef<{ key: string; startX: number; startWidth: number } | null>(null)
  const resizeRafRef = useRef<number | null>(null)
  const pendingResizeRef = useRef<{ key: string; width: number } | null>(null)
  const resizeHandlersRef = useRef<{ move: ((event: MouseEvent) => void) | null; up: (() => void) | null }>({ move: null, up: null })
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const rafIdRef = useRef<number | null>(null)
  const latestScrollTopRef = useRef(0)
  const latestViewportHeightRef = useRef(0)

  const handleMouseDown = useCallback((e: React.MouseEvent, colKey: string, currentWidth: number) => {
    e.preventDefault()
    resizing.current = { key: colKey, startX: e.clientX, startWidth: currentWidth }

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const currentResize = resizing.current
      if (!currentResize) return
      const diff = moveEvent.clientX - currentResize.startX
      const newWidth = Math.max(50, currentResize.startWidth + diff)
      pendingResizeRef.current = { key: currentResize.key, width: newWidth }
      if (resizeRafRef.current !== null) return
      resizeRafRef.current = window.requestAnimationFrame(() => {
        resizeRafRef.current = null
        const pending = pendingResizeRef.current
        if (!pending) return
        setColWidths((prev) => (prev[pending.key] === pending.width ? prev : { ...prev, [pending.key]: pending.width }))
      })
    }

    const handleMouseUp = () => {
      resizing.current = null
      if (resizeRafRef.current !== null) {
        window.cancelAnimationFrame(resizeRafRef.current)
        resizeRafRef.current = null
      }
      const pending = pendingResizeRef.current
      pendingResizeRef.current = null
      if (pending) {
        setColWidths((prev) => (prev[pending.key] === pending.width ? prev : { ...prev, [pending.key]: pending.width }))
      }
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
      resizeHandlersRef.current = { move: null, up: null }
    }

    resizeHandlersRef.current = { move: handleMouseMove, up: handleMouseUp }
    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)
  }, [])

  useEffect(() => {
    return () => {
      resizing.current = null
      if (resizeRafRef.current !== null) {
        window.cancelAnimationFrame(resizeRafRef.current)
        resizeRafRef.current = null
      }
      if (resizeHandlersRef.current.move) {
        document.removeEventListener('mousemove', resizeHandlersRef.current.move)
      }
      if (resizeHandlersRef.current.up) {
        document.removeEventListener('mouseup', resizeHandlersRef.current.up)
      }
    }
  }, [])

  const getRowKey = (record: T, index: number) => {
    if (typeof rowKey === 'function') return rowKey(record, index)
    return record[rowKey] ?? index
  }

  const getValue = (record: T, col: Column<T>) => {
    if (col.dataIndex) return record[col.dataIndex]
    return undefined
  }

  const getColWidth = (col: Column<T>) => {
    const key = col.key || col.dataIndex || ''
    if (key && colWidths[key]) return colWidths[key]
    if (typeof col.width === 'number') return col.width
    return col.width
  }

  const virtualOverscan = Math.max(0, virtual?.overscan ?? 6)
  const virtualThreshold = Math.max(0, virtual?.threshold ?? 200)
  const virtualRowHeight = virtual?.rowHeight ?? 34
  const virtualEnabled = Boolean(
    virtual?.enabled
      && !loading
      && dataSource.length > virtualThreshold
      && virtualRowHeight > 0
  )

  useEffect(() => {
    if (!virtualEnabled || !scrollRef.current) return

    const el = scrollRef.current
    const updateViewport = () => {
      const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight)
      const rawScrollTop = el.scrollTop
      const nextScrollTop = Math.max(
        0,
        Math.min(maxScrollTop, maxScrollTop - rawScrollTop <= 1 ? maxScrollTop : Math.round(rawScrollTop))
      )
      const nextViewportHeight = el.clientHeight
      latestScrollTopRef.current = nextScrollTop
      latestViewportHeightRef.current = nextViewportHeight
      setScrollTop((prev) => (prev === nextScrollTop ? prev : nextScrollTop))
      setViewportHeight((prev) => (prev === nextViewportHeight ? prev : nextViewportHeight))
    }

    updateViewport()

    const onScroll = () => {
      const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight)
      const rawScrollTop = el.scrollTop
      latestScrollTopRef.current = Math.max(
        0,
        Math.min(maxScrollTop, maxScrollTop - rawScrollTop <= 1 ? maxScrollTop : Math.round(rawScrollTop))
      )
      latestViewportHeightRef.current = el.clientHeight
      if (rafIdRef.current !== null) return

      rafIdRef.current = window.requestAnimationFrame(() => {
        rafIdRef.current = null
        const nextScrollTop = latestScrollTopRef.current
        const nextViewportHeight = latestViewportHeightRef.current
        setScrollTop((prev) => (prev === nextScrollTop ? prev : nextScrollTop))
        setViewportHeight((prev) => (prev === nextViewportHeight ? prev : nextViewportHeight))
      })
    }

    el.addEventListener('scroll', onScroll, { passive: true })

    const observer = new ResizeObserver(() => {
      const nextViewportHeight = el.clientHeight
      latestViewportHeightRef.current = nextViewportHeight
      setViewportHeight((prev) => (prev === nextViewportHeight ? prev : nextViewportHeight))
    })
    observer.observe(el)

    return () => {
      el.removeEventListener('scroll', onScroll)
      observer.disconnect()
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current)
        rafIdRef.current = null
      }
    }
  }, [virtualEnabled])

  const virtualWindow = useMemo(() => {
    if (!virtualEnabled) {
      return {
        start: 0,
        end: dataSource.length,
        topSpacerHeight: 0,
        bottomSpacerHeight: 0,
      }
    }

    const normalizedScrollTop = Math.max(0, Math.round(scrollTop))
    const visibleCount = Math.max(1, Math.ceil((viewportHeight || virtualRowHeight) / virtualRowHeight))
    const start = Math.max(0, Math.floor(normalizedScrollTop / virtualRowHeight) - virtualOverscan)
    const end = Math.min(dataSource.length, start + visibleCount + virtualOverscan * 2)

    return {
      start,
      end,
      topSpacerHeight: Math.max(0, Math.round(start * virtualRowHeight)),
      bottomSpacerHeight: Math.max(0, Math.round((dataSource.length - end) * virtualRowHeight)),
    }
  }, [virtualEnabled, dataSource.length, viewportHeight, scrollTop, virtualOverscan, virtualRowHeight])

  const showSkeletonHeader = loading && columns.length <= 1
  const skeletonColumnCount = columns.length + (showSkeletonHeader ? SKELETON_FALLBACK_COLUMNS : 0)

  const renderRows = virtualEnabled
    ? dataSource.slice(virtualWindow.start, virtualWindow.end)
    : dataSource

  const scrollStyle: React.CSSProperties = {
    overflowX: scroll?.x ? 'auto' : undefined,
    overflowY: scroll?.y ? 'auto' : undefined,
    maxHeight: scroll?.y,
  }

  const tableStyle: React.CSSProperties | undefined = scroll?.x
    ? { minWidth: scroll.x === 'max-content' ? 'max-content' : scroll.x }
    : undefined

  useEffect(() => {
    if (!virtualEnabled || !scrollRef.current) return

    const refreshViewport = () => {
      const el = scrollRef.current
      if (!el) return
      const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight)
      const nextScrollTop = Math.max(0, Math.min(maxScrollTop, Math.round(el.scrollTop)))
      const nextViewportHeight = el.clientHeight
      latestScrollTopRef.current = nextScrollTop
      latestViewportHeightRef.current = nextViewportHeight
      setScrollTop((prev) => (prev === nextScrollTop ? prev : nextScrollTop))
      setViewportHeight((prev) => (prev === nextViewportHeight ? prev : nextViewportHeight))
    }

    window.addEventListener('focus', refreshViewport)
    document.addEventListener('visibilitychange', refreshViewport)
    return () => {
      window.removeEventListener('focus', refreshViewport)
      document.removeEventListener('visibilitychange', refreshViewport)
    }
  }, [virtualEnabled])

  return (
    <div className={`ui-table-wrapper ui-table-${size} ${className}`} style={style}>
      <div className={`ui-table-scroll ${virtualEnabled ? 'ui-table-scroll-virtual' : ''}`} ref={scrollRef} style={scrollStyle}>
        <table className={`ui-table ${virtualEnabled ? 'ui-table-virtual-enabled' : ''}`} style={tableStyle}>
          <colgroup>
            {columns.map((col, index) => (
              <col key={col.key || col.dataIndex || String(index)} style={{ width: getColWidth(col), minWidth: getColWidth(col) }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {columns.map((col, index) => (
                <th key={col.key || col.dataIndex || String(index)} style={{ position: 'sticky', top: 0, textAlign: col.align }}>
                  {col.title}
                  {resizable && (
                    <span
                      className="ui-table-resize-handle"
                      onMouseDown={(e) => {
                        const key = col.key || col.dataIndex || String(index)
                        handleMouseDown(e, key, colWidths[key] || (typeof col.width === 'number' ? col.width : 150))
                      }}
                    />
                  )}
                </th>
              ))}
              {showSkeletonHeader && Array.from({ length: SKELETON_FALLBACK_COLUMNS }, (_, index) => (
                <th key={`skeleton-${index}`}>
                  <div className="ui-table-skeleton-line" style={{ width: `${SKELETON_HEADER_WIDTHS[index % SKELETON_HEADER_WIDTHS.length]}px`, height: 10 }} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              Array.from({ length: SKELETON_ROWS }, (_, rowIndex) => (
                <tr key={`skeleton-${rowIndex}`} className="ui-table-loading-row" aria-hidden style={{ '--i': rowIndex } as React.CSSProperties}>
                  {Array.from({ length: skeletonColumnCount }, (_, colIndex) => (
                    <td key={colIndex}>
                      {isNarrowColumn(columns[colIndex]) ? null : <div
                        className="ui-table-skeleton-line"
                        style={{ width: `${SKELETON_CELL_WIDTHS[(rowIndex * 3 + colIndex * 5) % SKELETON_CELL_WIDTHS.length]}%` }}
                      />}
                    </td>
                  ))}
                </tr>
              ))
            ) : dataSource.length === 0 ? null : (
              <>
                {virtualEnabled && virtualWindow.topSpacerHeight > 0 && (
                  <tr className="ui-table-virtual-spacer" aria-hidden>
                    <td colSpan={columns.length} style={{ height: virtualWindow.topSpacerHeight }} />
                  </tr>
                )}
                {renderRows.map((record, index) => {
                  const actualIndex = virtualEnabled ? virtualWindow.start + index : index
                  return (
                    <tr key={getRowKey(record, actualIndex)} {...onRow?.(record, actualIndex)}>
                      {columns.map((col, colIndex) => (
                        <td key={col.key || col.dataIndex || String(colIndex)} className={col.ellipsis ? 'ellipsis' : ''} style={col.align ? { textAlign: col.align } : undefined}>
                          {col.render ? col.render(getValue(record, col), record, actualIndex) : getValue(record, col)}
                        </td>
                      ))}
                    </tr>
                  )
                })}
                {virtualEnabled && virtualWindow.bottomSpacerHeight > 0 && (
                  <tr className="ui-table-virtual-spacer" aria-hidden>
                    <td colSpan={columns.length} style={{ height: virtualWindow.bottomSpacerHeight }} />
                  </tr>
                )}
              </>
            )}
          </tbody>
        </table>
        {!loading && dataSource.length === 0 && (
          <div className="ui-table-empty-overlay" aria-label="empty">
            <div className="ui-table-empty-overlay-content">
              <div className="ui-table-empty-icon">
                <svg width="64" height="48" viewBox="0 0 64 48" fill="none">
                  <ellipse cx="32" cy="44" rx="32" ry="4" fill="currentColor" opacity="0.08"/>
                  <rect x="12" y="8" width="40" height="30" rx="4" stroke="currentColor" opacity="0.15" strokeWidth="1.5" fill="none"/>
                  <line x1="12" y1="16" x2="52" y2="16" stroke="currentColor" opacity="0.1" strokeWidth="1.5"/>
                  <rect x="18" y="21" width="12" height="2" rx="1" fill="currentColor" opacity="0.12"/>
                  <rect x="18" y="27" width="20" height="2" rx="1" fill="currentColor" opacity="0.08"/>
                  <rect x="18" y="33" width="8" height="2" rx="1" fill="currentColor" opacity="0.06"/>
                </svg>
              </div>
              <div className="ui-table-empty-text">暂无数据</div>
              <div className="ui-table-empty-hint">当前没有可显示的记录</div>
            </div>
          </div>
        )}
      </div>
      {pagination && (() => {
        const totalPages = Math.max(1, Math.ceil(pagination.total / pagination.pageSize))
        return (
          <div className="ui-table-pagination">
            <span>共 {pagination.total} 条</span>
            <div className="ui-pagination">
              <button disabled={pagination.page <= 1} onClick={() => pagination.onChange(pagination.page - 1)}>上一页</button>
              <span>{pagination.page} / {totalPages}</span>
              <button disabled={pagination.page >= totalPages} onClick={() => pagination.onChange(pagination.page + 1)}>下一页</button>
            </div>
          </div>
        )
      })()}
    </div>
  )
}
