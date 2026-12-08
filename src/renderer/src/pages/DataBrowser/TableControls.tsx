import React, { useEffect, useState } from 'react'
import { Search, X } from 'lucide-react'

/** 独立持有输入草稿，避免每输入一个字符重渲染整棵 TableData 树 */
export const TableSearchBox: React.FC<{
  value: string
  onSearch: (keyword: string) => void
  onClear: () => void
}> = React.memo(({ value, onSearch, onClear }) => {
  const [draft, setDraft] = useState(value)

  useEffect(() => {
    setDraft(value)
  }, [value])

  const handleClear = () => {
    setDraft('')
    onClear()
  }

  return (
    <div className={`db-search ${value ? 'active' : ''}`}>
      <Search size={12.5} strokeWidth={1.7} />
      <input
        value={draft}
        placeholder="搜索文本字段，回车确认"
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onSearch(draft.trim())
          if (e.key === 'Escape') handleClear()
        }}
      />
      {draft && <button type="button" title="清除" onClick={handleClear}><X size={11.5} strokeWidth={1.8} /></button>}
    </div>
  )
})

/** 独立持有页码草稿，避免页码输入重渲染整表 */
export const TablePageJumpInput: React.FC<{
  page: number
  onJump: (targetPage: number) => void
}> = React.memo(({ page, onJump }) => {
  const [draft, setDraft] = useState(String(page))

  useEffect(() => {
    setDraft(String(page))
  }, [page])

  const commit = () => {
    const n = Number(draft)
    if (!Number.isFinite(n) || n < 1) {
      setDraft(String(page))
      return
    }
    onJump(n)
  }

  return (
    <input
      className="db-page-input"
      value={draft}
      title="输入页码后回车跳转"
      onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
      onKeyDown={(e) => { if (e.key === 'Enter') commit() }}
      onBlur={() => setDraft(String(page))}
    />
  )
})
