import React, { useCallback, useRef, useEffect } from 'react'
import { Button, Select, Tooltip } from '../../components/ui'
import {
  Play,
  ScanSearch,
  Wand2,
  BookMarked,
  ListVideo,
  Square,
} from 'lucide-react'
import Editor, { loader } from '@monaco-editor/react'
import { defineMonacoThemes, getMonacoTheme } from '../../utils/monaco-theme'
import { getErrorMessage } from '../../utils/error-info'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api'
import 'monaco-editor/esm/vs/basic-languages/sql/sql.contribution'
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'
import { ResultPanel } from './ResultPanel'
import { SnippetManager } from './SnippetManager'
import { useTabStore, QueryTab } from '../../stores/tab.store'
import { useDatabaseStore } from '../../stores/database.store'
import { useAppStore } from '../../stores/app.store'
import { api } from '../../utils/ipc'
import type { QueryResult } from '../../../../shared/types/query'
import { findCurrentStatement } from './current-statement'
import { splitSqlStatements } from '../../../../shared/sql-splitter'

// QueryEditor 首次加载时再初始化 Monaco，避免主入口首包引入
if (!(self as any).__MYSQL_TOOL_MONACO_READY__) {
  ;(self as any).MonacoEnvironment = {
    getWorker() {
      return new editorWorker()
    }
  }
  loader.config({ monaco })
  ;(self as any).__MYSQL_TOOL_MONACO_READY__ = true
}

// SQL 关键字
const SQL_KEYWORDS = [
  'SELECT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'LIKE', 'BETWEEN',
  'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'CREATE', 'TABLE',
  'ALTER', 'DROP', 'INDEX', 'VIEW', 'DATABASE', 'SCHEMA', 'PRIMARY', 'KEY',
  'FOREIGN', 'REFERENCES', 'CONSTRAINT', 'UNIQUE', 'DEFAULT', 'NULL', 'AUTO_INCREMENT',
  'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'CROSS', 'ON', 'AS', 'DISTINCT',
  'ORDER', 'BY', 'ASC', 'DESC', 'GROUP', 'HAVING', 'LIMIT', 'OFFSET',
  'UNION', 'ALL', 'EXISTS', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END',
  'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'IF', 'IFNULL', 'COALESCE', 'CONCAT',
  'VARCHAR', 'INT', 'BIGINT', 'TEXT', 'DATETIME', 'TIMESTAMP', 'DECIMAL', 'BOOLEAN',
]

// 每个编辑器模型各自的补全数据，避免多个查询标签互相覆盖
type CompletionData = { tables: string[]; columns: Map<string, string[]> }
const EMPTY_COMPLETION: CompletionData = { tables: [], columns: new Map() }
const completionByModel = new Map<string, CompletionData>()
const columnNameCache = new Map<string, Promise<string[]>>()

const COLUMN_NAME_CACHE_MAX = 200

const loadColumnNames = (connectionId: string, database: string, table: string): Promise<string[]> => {
  const key = `${connectionId}:${database}:${table}`
  const existing = columnNameCache.get(key)
  if (existing) return existing
  const storeCols = useDatabaseStore.getState().columns[key]
  if (storeCols) {
    const resolved = Promise.resolve(storeCols.map((c) => c.name))
    columnNameCache.set(key, resolved)
    return resolved
  }
  const pending = api.meta.columns(connectionId, database, table).then((cols) => cols.map((c) => c.name))
  pending.catch(() => columnNameCache.delete(key))
  if (columnNameCache.size >= COLUMN_NAME_CACHE_MAX) {
    const oldestKey = columnNameCache.keys().next().value
    if (oldestKey) columnNameCache.delete(oldestKey)
  }
  columnNameCache.set(key, pending)
  return pending
}

const COLUMN_LOAD_LIMIT = 20
const COLUMN_LOAD_CONCURRENCY = 4
const COLUMN_LOAD_TIMEOUT_MS = 5000
const COMPLETION_MAX_ITEMS = 300
const COMPLETION_MAX_COLUMN_ITEMS = 180
const QUERY_SLOW_HINT_SECONDS = 8

const pushSuggestion = (
  target: monaco.languages.CompletionItem[],
  item: monaco.languages.CompletionItem,
  maxItems = COMPLETION_MAX_ITEMS
) => {
  if (target.length < maxItems) {
    target.push(item)
  }
}

const pushColumnSuggestions = (
  target: monaco.languages.CompletionItem[],
  columns: Map<string, string[]>,
  range: monaco.IRange,
  prefix: string,
  sortText: string,
  maxItems = COMPLETION_MAX_COLUMN_ITEMS,
) => {
  const normalizedPrefix = prefix.trim().toLowerCase()
  for (const [table, cols] of columns.entries()) {
    for (const col of cols) {
      if (target.length >= maxItems) return
      if (normalizedPrefix && !col.toLowerCase().startsWith(normalizedPrefix)) continue
      target.push({
        label: col,
        kind: monaco.languages.CompletionItemKind.Field,
        insertText: col,
        detail: table,
        range,
        sortText,
      })
    }
  }
}


const withTimeout = async <T,>(promise: Promise<T>, timeoutMs: number): Promise<T> => {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('load columns timeout')), timeoutMs)
    promise
      .then((value) => {
        clearTimeout(timer)
        resolve(value)
      })
      .catch((err) => {
        clearTimeout(timer)
        reject(err)
      })
  })
}

const runWithConcurrency = async <T,>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> => {
  if (!items.length) return
  let cursor = 0
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = cursor
      cursor += 1
      if (index >= items.length) break
      await worker(items[index])
    }
  })
  await Promise.allSettled(workers)
}

// 获取光标前的上下文
const getContext = (textBefore: string): 'select' | 'from' | 'where' | 'join' | 'set' | 'other' => {
  const upper = textBefore.toUpperCase()
  // 找最后一个关键字
  const selectIdx = upper.lastIndexOf('SELECT')
  const fromIdx = upper.lastIndexOf('FROM')
  const whereIdx = upper.lastIndexOf('WHERE')
  const joinIdx = Math.max(upper.lastIndexOf('JOIN'), upper.lastIndexOf('ON'))
  const setIdx = upper.lastIndexOf('SET')
  const orderIdx = upper.lastIndexOf('ORDER BY')
  const groupIdx = upper.lastIndexOf('GROUP BY')

  const maxIdx = Math.max(selectIdx, fromIdx, whereIdx, joinIdx, setIdx, orderIdx, groupIdx)
  if (maxIdx === -1) return 'other'
  if (maxIdx === selectIdx) return 'select'
  if (maxIdx === fromIdx || maxIdx === joinIdx) return 'from'
  if (maxIdx === whereIdx || maxIdx === setIdx || maxIdx === orderIdx || maxIdx === groupIdx) return 'where'
  return 'other'
}

// 注册 SQL 补全提供者（只注册一次）
let completionProviderRegistered = false
const registerSqlCompletion = () => {
  if (completionProviderRegistered) return
  completionProviderRegistered = true

  monaco.languages.registerCompletionItemProvider('sql', {
    triggerCharacters: [' ', '.', ','],
    provideCompletionItems: (model, position) => {
      const word = model.getWordUntilPosition(position)
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      }

      const prefix = (word.word || '').toLowerCase()

      // 获取光标前的文本
      const textBefore = model.getValueInRange({
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: position.lineNumber,
        endColumn: position.column,
      })

      const context = getContext(textBefore)
      const suggestions: monaco.languages.CompletionItem[] = []
      const { tables: globalTables, columns: globalColumns } = completionByModel.get(model.uri.toString()) ?? EMPTY_COMPLETION

      // 始终提供关键字
      SQL_KEYWORDS.forEach(kw => {
        if (prefix && !kw.toLowerCase().startsWith(prefix)) return
        pushSuggestion(suggestions, {
          label: kw,
          kind: monaco.languages.CompletionItemKind.Keyword,
          insertText: kw,
          range,
          sortText: '9',
        })
      })

      // 根据上下文提供优先补全
      if (context === 'select') {
        // SELECT 后面：字段、*、函数优先
        if (!prefix || '*'.startsWith(prefix)) {
          pushSuggestion(suggestions, {
            label: '*',
            kind: monaco.languages.CompletionItemKind.Operator,
            insertText: '*',
            detail: '所有字段',
            range,
            sortText: '0',
          })
        }

        pushColumnSuggestions(suggestions, globalColumns, range, prefix, '1')

        ;['COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'DISTINCT'].forEach(fn => {
          if (prefix && !fn.toLowerCase().startsWith(prefix)) return
          pushSuggestion(suggestions, {
            label: fn,
            kind: monaco.languages.CompletionItemKind.Function,
            insertText: fn + '()',
            detail: '函数',
            range,
            sortText: '2',
          })
        })
      } else if (context === 'from') {
        // FROM/JOIN 后面：表名优先
        globalTables.forEach(table => {
          if (prefix && !table.toLowerCase().startsWith(prefix)) return
          pushSuggestion(suggestions, {
            label: table,
            kind: monaco.languages.CompletionItemKind.Class,
            insertText: table,
            detail: '表',
            range,
            sortText: '0',
          })
        })
      } else if (context === 'where') {
        // WHERE/SET/ORDER BY 后面：字段优先
        pushColumnSuggestions(suggestions, globalColumns, range, prefix, '0')
      } else {
        // 其他情况：表名也提示
        globalTables.forEach(table => {
          if (prefix && !table.toLowerCase().startsWith(prefix)) return
          pushSuggestion(suggestions, {
            label: table,
            kind: monaco.languages.CompletionItemKind.Class,
            insertText: table,
            detail: '表',
            range,
            sortText: '1',
          })
        })
      }

      return { suggestions: suggestions.slice(0, COMPLETION_MAX_ITEMS) }
    }
  })
}


const shouldUseBatchExecution = (sql: string): boolean => {
  const trimmed = sql.trim()
  if (!trimmed) return false

  if (/^\s*DELIMITER\s+/im.test(trimmed)
    || /^\s*CREATE\s+(?:DEFINER\s*=\s*\S+\s+)?(?:OR\s+REPLACE\s+)?(?:TRIGGER|PROCEDURE|FUNCTION|EVENT)\b/i.test(trimmed)) {
    return true
  }

  const withoutTrailingSemicolon = trimmed.replace(/;\s*$/, '')
  if (/;\s*\S/.test(withoutTrailingSemicolon)) {
    return true
  }

  const createTableMatches = withoutTrailingSemicolon.match(/\bCREATE\s+TABLE\b/gi)
  return (createTableMatches?.length ?? 0) > 1
}

const extractUserVariables = (sql: string): Set<string> => {
  const variables = new Set<string>()
  let inSingle = false
  let inDouble = false
  let inBacktick = false
  let inLineComment = false
  let inBlockComment = false

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i]
    const next = sql[i + 1]

    if (inLineComment) {
      if (ch === '\n') inLineComment = false
      continue
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false
        i += 1
      }
      continue
    }
    if (inSingle) {
      if (ch === "'" && next === "'") {
        i += 1
        continue
      }
      if (ch === '\\') {
        i += 1
        continue
      }
      if (ch === "'") inSingle = false
      continue
    }
    if (inDouble) {
      if (ch === '"' && next === '"') {
        i += 1
        continue
      }
      if (ch === '\\') {
        i += 1
        continue
      }
      if (ch === '"') inDouble = false
      continue
    }
    if (inBacktick) {
      if (ch === '`') inBacktick = false
      continue
    }

    if (ch === '-' && next === '-') {
      inLineComment = true
      i += 1
      continue
    }
    if (ch === '#') {
      inLineComment = true
      continue
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true
      i += 1
      continue
    }
    if (ch === "'") {
      inSingle = true
      continue
    }
    if (ch === '"') {
      inDouble = true
      continue
    }
    if (ch === '`') {
      inBacktick = true
      continue
    }
    if (ch !== '@') continue

    const match = sql.slice(i + 1).match(/^([A-Za-z0-9_$]+)/)
    if (!match) continue

    variables.add(match[1].toLowerCase())
    i += match[1].length
  }
  return variables
}

const getUserVariableAssignmentsBefore = (sql: string, offset: number, currentStatement: string): string[] => {
  const requiredVariables = extractUserVariables(currentStatement)
  if (requiredVariables.size === 0) return []

  const assignments = splitSqlStatements(sql.slice(0, offset))
    .map((statement) => {
      const match = statement.match(/^\s*SET\s+@([A-Za-z0-9_$]+)\b/i)
      return match ? { variable: match[1].toLowerCase(), statement } : null
    })
    .filter((item): item is { variable: string; statement: string } => !!item)

  const selectedReversed: string[] = []
  for (let i = assignments.length - 1; i >= 0; i -= 1) {
    const assignment = assignments[i]
    if (!requiredVariables.has(assignment.variable)) continue

    selectedReversed.push(assignment.statement)
    requiredVariables.delete(assignment.variable)
    extractUserVariables(assignment.statement).forEach((variable) => {
      if (variable !== assignment.variable) {
        requiredVariables.add(variable)
      }
    })
  }

  return selectedReversed.reverse()
}

const getExecutableSql = (editor: any, fallbackSql: string, mode: 'current' | 'all'): string => {
  if (mode === 'all' || !editor) return fallbackSql.trim()

  const selection = editor.getSelection?.()
  const model = editor.getModel?.()
  if (!model) return fallbackSql.trim()

  if (selection && !selection.isEmpty?.()) {
    const selected = model.getValueInRange(selection).trim()
    if (selected) return selected
  }

  const position = editor.getPosition?.()
  if (!position) return fallbackSql.trim()
  const offset = model.getOffsetAt(position)
  const currentStatement = findCurrentStatement(fallbackSql, offset)
  if (!currentStatement) return ''
  const userVariableAssignments = getUserVariableAssignmentsBefore(fallbackSql, offset, currentStatement)
  return [...userVariableAssignments, currentStatement].join(';\n')
}

const normalizeExplainSql = (sql: string): string => {
  const trimmed = sql.trim().replace(/;+\s*$/, '').trim()
  return trimmed.replace(/^EXPLAIN(?:\s+(?:ANALYZE|FORMAT\s*=\s*(?:TREE|JSON|TRADITIONAL)))?\s+/i, '').trim()
}

const createExecutionId = (tabId: string): string => `${tabId}-${Date.now()}-${Math.random().toString(36).slice(2)}`

const CONTENT_SYNC_DEBOUNCE_MS = 200

const QueryRunningTimer: React.FC<{ startedAt: number | null }> = React.memo(({ startedAt }) => {
  const [elapsedMs, setElapsedMs] = React.useState(0)

  useEffect(() => {
    if (!startedAt) {
      setElapsedMs(0)
      return
    }
    const update = () => setElapsedMs(Date.now() - startedAt)
    update()
    const timer = window.setInterval(update, 500)
    return () => window.clearInterval(timer)
  }, [startedAt])

  const runningSeconds = Math.max(0, Math.floor(elapsedMs / 1000))
  const showSlowQueryHint = runningSeconds >= QUERY_SLOW_HINT_SECONDS
  return (
    <span style={{ fontSize: 12, color: showSlowQueryHint ? 'var(--warning)' : 'var(--text-muted)', minWidth: 160 }}>
      {showSlowQueryHint ? `长查询执行中 ${runningSeconds}s` : `执行中 ${runningSeconds}s`}
    </span>
  )
})

interface Props {
  tabId: string
}

const QueryEditor: React.FC<Props> = ({ tabId }) => {
  const [snippetOpen, setSnippetOpen] = React.useState(false)
  const editorRef = useRef<any>(null)
  const executionIdRef = useRef<string | null>(null)
  const runningQueryRef = useRef<{ connectionId: string | null; isExecuting: boolean }>({ connectionId: null, isExecuting: false })
  const tab = useTabStore((s) => s.tabs.find((t) => t.id === tabId)) as QueryTab | undefined
  const setQueryResult = useTabStore((s) => s.setQueryResult)
  const setQueryExecuting = useTabStore((s) => s.setQueryExecuting)
  const setQueryError = useTabStore((s) => s.setQueryError)
  const updateQueryContent = useTabStore((s) => s.updateQueryContent)
  const setQueryDatabase = useTabStore((s) => s.setQueryDatabase)
  const databases = useDatabaseStore((s) => s.databases)
  const isDatabaseOpen = useDatabaseStore((s) => s.isDatabaseOpen)
  const resolvedTheme = useAppStore((s) => s.resolvedTheme)
  const executeRef = useRef<(mode: 'current' | 'all') => void>(() => {})

  const latestContentRef = useRef(tab?.content ?? '')
  const syncTimerRef = useRef<number | null>(null)
  const [hasSql, setHasSql] = React.useState(() => Boolean(tab?.content.trim()))

  useEffect(() => {
    if (!tab) return
    if (syncTimerRef.current === null && tab.content !== latestContentRef.current) {
      latestContentRef.current = tab.content
      setHasSql(Boolean(tab.content.trim()))
      const model = editorRef.current?.getModel?.()
      if (model && model.getValue() !== tab.content) {
        model.setValue(tab.content)
      }
    }
  }, [tab?.content])

  const flushContentToStore = useCallback(() => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current)
      syncTimerRef.current = null
    }
    const current = useTabStore.getState().tabs.find((t) => t.id === tabId) as QueryTab | undefined
    if (current && current.content !== latestContentRef.current) {
      updateQueryContent(tabId, latestContentRef.current)
    }
  }, [tabId, updateQueryContent])

  useEffect(() => () => flushContentToStore(), [flushContentToStore])

  const handleEditorChange = useCallback((value: string | undefined) => {
    const next = value || ''
    latestContentRef.current = next
    const nextHasSql = Boolean(next.trim())
    setHasSql((prev) => (prev === nextHasSql ? prev : nextHasSql))
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current)
    }
    syncTimerRef.current = window.setTimeout(() => {
      syncTimerRef.current = null
      updateQueryContent(tabId, latestContentRef.current)
    }, CONTENT_SYNC_DEBOUNCE_MS)
  }, [tabId, updateQueryContent])

  const activeConnectionId = tab?.connectionId ?? null
  const activeDatabase = tab?.database ?? null

  const openDbOptions = activeConnectionId
    ? (databases[activeConnectionId] || [])
        .filter((d) => isDatabaseOpen(activeConnectionId, d.name))
        .map((d) => ({ value: d.name, label: d.name }))
    : []

  const databaseInOpenList = !!activeDatabase && openDbOptions.some((opt) => opt.value === activeDatabase)
  const hasSelectedDatabase = !!activeDatabase
  const hasValidDatabase = hasSelectedDatabase && databaseInOpenList
  const executeBlockedReason = !hasSelectedDatabase
    ? '请先选择数据库'
    : !hasValidDatabase
      ? `当前数据库「${activeDatabase}」已关闭或不可用`
      : ''

  const dbOptions = activeDatabase && !databaseInOpenList
    ? [{ value: activeDatabase, label: `${activeDatabase}（已关闭）`, disabled: true }, ...openDbOptions]
    : openDbOptions

  useEffect(() => {
    runningQueryRef.current = {
      connectionId: activeConnectionId,
      isExecuting: !!tab?.isExecuting,
    }
  }, [activeConnectionId, tab?.isExecuting])

  useEffect(() => {
    return () => {
      const { connectionId, isExecuting } = runningQueryRef.current
      const executionId = executionIdRef.current
      if (!connectionId || !isExecuting || !executionId) return
      executionIdRef.current = null
      void api.query.cancel(connectionId, executionId).catch(() => {
        // Component is unmounting; there is no safe UI surface for this error.
      })
    }
  }, [])

  // 注册 SQL 补全
  const tableList = useDatabaseStore((s) => (activeConnectionId && activeDatabase ? s.tables[`${activeConnectionId}:${activeDatabase}`] : undefined))
  const [editorModelUri, setEditorModelUri] = React.useState<string | null>(null)

  useEffect(() => {
    registerSqlCompletion()
    if (!editorModelUri) return
    const updateCompletionData = (names: string[], columns: Map<string, string[]>) => {
      completionByModel.set(editorModelUri, { tables: names, columns })
    }

    if (!activeConnectionId || !activeDatabase || !tableList) {
      updateCompletionData([], new Map())
      return
    }

    const tableNames = tableList.map(t => t.name)
    const columnsMap = new Map<string, string[]>()
    let canceled = false

    // 基础补全优先可用（共享同一个 columnsMap 引用，随异步加载渐进填充）
    updateCompletionData(tableNames, columnsMap)

    const loadColumns = async () => {
      const targets = tableList.slice(0, COLUMN_LOAD_LIMIT)

      await runWithConcurrency(targets, COLUMN_LOAD_CONCURRENCY, async (t) => {
        if (canceled) return
        try {
          const names = await withTimeout(
            loadColumnNames(activeConnectionId, activeDatabase, t.name),
            COLUMN_LOAD_TIMEOUT_MS
          )
          if (canceled) return
          columnsMap.set(t.name, names)
        } catch {
          // 单表失败不阻断整体补全
        }
      })
    }

    void loadColumns()

    return () => {
      canceled = true
    }
  }, [activeConnectionId, activeDatabase, tableList, editorModelUri])

  useEffect(() => () => {
    if (editorModelUri) completionByModel.delete(editorModelUri)
  }, [editorModelUri])


  const handleEditorMount = (editor: any) => {
    editorRef.current = editor
    setEditorModelUri(editor.getModel()?.uri.toString() ?? null)
    editor.addAction({ id: 'kmysql.executeCurrent', label: '执行当前语句', keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter], run: () => executeRef.current('current') })
    editor.addAction({ id: 'kmysql.executeAll', label: '执行全部', keybindings: [monaco.KeyCode.F5], run: () => executeRef.current('all') })
  }

  const handleExecute = useCallback(async (mode: 'current' | 'all' = 'current') => {
    flushContentToStore()
    const sqlContent = latestContentRef.current
    if (!tab || !activeConnectionId || !sqlContent.trim()) return
    if (!hasValidDatabase) {
      setQueryError(tab.id, executeBlockedReason || '请先选择有效数据库后再执行')
      return
    }
    const executableSql = getExecutableSql(editorRef.current, sqlContent, mode)
    if (!executableSql.trim()) {
      setQueryError(tab.id, '没有可执行的 SQL 语句')
      return
    }
    const executionId = createExecutionId(tab.id)
    executionIdRef.current = executionId
    runningQueryRef.current = { connectionId: activeConnectionId, isExecuting: true }
    setQueryExecuting(tab.id, true)
    try {
      let result: QueryResult

      const executeOptions = {
        stopOnError: mode !== 'all',
        limitResultRows: true,
        saveHistory: true,
        scriptMode: 'query' as const,
        executionId,
      }

      if (mode === 'all' || shouldUseBatchExecution(executableSql)) {
        result = await api.query.executeMulti(activeConnectionId, executableSql, activeDatabase || '', executeOptions)
      } else {
        result = await api.query.execute(activeConnectionId, executableSql, activeDatabase || '', { executionId })
      }

      if (executionIdRef.current !== executionId) return
      executionIdRef.current = null
      runningQueryRef.current = { connectionId: activeConnectionId, isExecuting: false }
      setQueryResult(tab.id, result)
      if ((result.failCount ?? 0) > 0) {
        const firstFailed = result.statementResults?.find((item) => !item.success)
        const summary = `执行完成：${result.successCount ?? 0} 条成功，${result.failCount ?? 0} 条失败`
        setQueryError(tab.id, firstFailed?.error ? `${summary}。第 ${firstFailed.index} 条：${firstFailed.error}` : summary)
      }
    } catch (e: any) {
      if (executionIdRef.current !== executionId) return
      executionIdRef.current = null
      runningQueryRef.current = { connectionId: activeConnectionId, isExecuting: false }
      setQueryError(tab.id, getErrorMessage(e, '执行失败'))
    }
  }, [tab, activeConnectionId, activeDatabase, hasSql, hasValidDatabase, executeBlockedReason, setQueryError, setQueryExecuting, setQueryResult])
  executeRef.current = (mode) => { void handleExecute(mode) }

  const handleCancel = useCallback(async () => {
    if (!tab || !activeConnectionId || !tab.isExecuting) return
    const executionId = executionIdRef.current || undefined
    executionIdRef.current = null
    runningQueryRef.current = { connectionId: activeConnectionId, isExecuting: false }
    try {
      await api.query.cancel(activeConnectionId, executionId)
      setQueryError(tab.id, '查询已取消')
    } catch (e: any) {
      setQueryError(tab.id, getErrorMessage(e, '取消失败'))
    }
  }, [tab, activeConnectionId, setQueryError])

  const handleExplain = useCallback(async () => {
    flushContentToStore()
    const sqlContent = latestContentRef.current
    if (!tab || !activeConnectionId || !sqlContent.trim()) return
    if (!hasValidDatabase) {
      setQueryError(tab.id, executeBlockedReason || '请先选择有效数据库后再执行')
      return
    }
    const executableSql = normalizeExplainSql(getExecutableSql(editorRef.current, sqlContent, 'current'))
    if (!executableSql) {
      setQueryError(tab.id, '没有可 Explain 的 SQL 语句')
      return
    }
    const executionId = createExecutionId(tab.id)
    executionIdRef.current = executionId
    runningQueryRef.current = { connectionId: activeConnectionId, isExecuting: true }
    setQueryExecuting(tab.id, true)
    try {
      const explainRows = await api.query.explain(activeConnectionId, executableSql, activeDatabase || '', { executionId })
      // 转换为 QueryResult 格式
      const result = {
        columns: [
          { name: 'id', type: 'INT', nullable: true, defaultValue: null, primaryKey: false, autoIncrement: false, comment: '' },
          { name: 'select_type', type: 'VARCHAR', nullable: true, defaultValue: null, primaryKey: false, autoIncrement: false, comment: '' },
          { name: 'table', type: 'VARCHAR', nullable: true, defaultValue: null, primaryKey: false, autoIncrement: false, comment: '' },
          { name: 'type', type: 'VARCHAR', nullable: true, defaultValue: null, primaryKey: false, autoIncrement: false, comment: '' },
          { name: 'possible_keys', type: 'VARCHAR', nullable: true, defaultValue: null, primaryKey: false, autoIncrement: false, comment: '' },
          { name: 'key', type: 'VARCHAR', nullable: true, defaultValue: null, primaryKey: false, autoIncrement: false, comment: '' },
          { name: 'rows', type: 'BIGINT', nullable: true, defaultValue: null, primaryKey: false, autoIncrement: false, comment: '' },
          { name: 'filtered', type: 'DECIMAL', nullable: true, defaultValue: null, primaryKey: false, autoIncrement: false, comment: '' },
          { name: 'Extra', type: 'VARCHAR', nullable: true, defaultValue: null, primaryKey: false, autoIncrement: false, comment: '' },
        ],
        rows: explainRows.map(r => ({
          id: r.id,
          select_type: r.selectType,
          table: r.table,
          type: r.type,
          possible_keys: r.possibleKeys,
          key: r.key,
          rows: r.rows,
          filtered: r.filtered,
          Extra: r.extra,
        })),
        affectedRows: 0,
        insertId: 0,
        executionTime: 0,
        rowCount: explainRows.length,
        sql: `EXPLAIN ${executableSql}`,
        isSelect: true,
      }
      if (executionIdRef.current !== executionId) return
      executionIdRef.current = null
      runningQueryRef.current = { connectionId: activeConnectionId, isExecuting: false }
      setQueryResult(tab.id, result)
    } catch (e: any) {
      if (executionIdRef.current !== executionId) return
      executionIdRef.current = null
      runningQueryRef.current = { connectionId: activeConnectionId, isExecuting: false }
      setQueryError(tab.id, getErrorMessage(e, '执行失败'))
    }
  }, [tab, activeConnectionId, activeDatabase, hasSql, hasValidDatabase, executeBlockedReason, setQueryError, setQueryExecuting, setQueryResult])

  const handleFormat = useCallback(async () => {
    flushContentToStore()
    const sqlContent = latestContentRef.current
    if (!tab || !sqlContent.trim()) return
    try {
      const formatted = await api.query.format(sqlContent)
      latestContentRef.current = formatted
      setHasSql(Boolean(formatted.trim()))
      const model = editorRef.current?.getModel?.()
      if (model && model.getValue() !== formatted) {
        model.setValue(formatted)
      }
      updateQueryContent(tab.id, formatted)
    } catch {
      // ignore
    }
  }, [tab, flushContentToStore, updateQueryContent])

  if (!tab) return null

  return (
    <div className="query-editor">
      <div className="query-editor-toolbar">
        <Select
          style={{ width: 196 }}
          placeholder="选择数据库"
          value={activeDatabase}
          onChange={(value) => tab && setQueryDatabase(tab.id, value as string)}
          options={dbOptions}
        />
        <Tooltip title="格式化 SQL">
          <Button size="small" variant="default" onClick={handleFormat}>
            <Wand2 size={13} strokeWidth={1.75} /> 格式化
          </Button>
        </Tooltip>
        <Tooltip title={executeBlockedReason || 'Explain 当前语句或选区'}>
          <Button size="small" variant="default" onClick={handleExplain} disabled={tab.isExecuting || !hasSql || !hasValidDatabase}>
            <ScanSearch size={13.5} strokeWidth={1.75} /> Explain
          </Button>
        </Tooltip>
        <Tooltip title="代码片段">
          <Button size="small" variant="default" onClick={() => setSnippetOpen(true)}>
            <BookMarked size={13} strokeWidth={1.75} /> 片段
          </Button>
        </Tooltip>
        {!hasValidDatabase && (
          <span style={{ color: 'var(--warning)', fontSize: 12 }}>
            {executeBlockedReason}
          </span>
        )}
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
          {tab.isExecuting && (
            <QueryRunningTimer startedAt={tab.executionStartedAt} />
          )}
          {tab.isExecuting && (
            <Tooltip title="取消当前执行">
              <Button size="small" variant="danger" onClick={handleCancel}>
                <Square size={11.5} strokeWidth={2} /> 取消
              </Button>
            </Tooltip>
          )}
          <Tooltip title={executeBlockedReason || '执行全部脚本 (F5)'}>
            <Button
              size="small"
              className="qe-tinted-btn"
              onClick={() => handleExecute('all')}
              disabled={tab.isExecuting || !hasSql || !hasValidDatabase}
            >
              <ListVideo size={13} strokeWidth={1.75} /> 全部
            </Button>
          </Tooltip>
          <Tooltip title={executeBlockedReason || '执行当前语句或选区 (Ctrl+Enter)'}>
            <Button
              variant="primary"
              size="small"
              onClick={() => handleExecute('current')}
              disabled={tab.isExecuting || !hasSql || !hasValidDatabase}
              loading={tab.isExecuting}
            >
              <Play size={12} strokeWidth={2.1} /> 运行
            </Button>
          </Tooltip>
        </div>
      </div>

      <PanelGroup direction="vertical" autoSaveId="query-editor-layout" className="query-editor-main">
        <Panel id="query-editor-sql" defaultSize={65} minSize={20}>
          <div className="query-editor-monaco">
            <Editor
              height="100%"
              width="100%"
              language="sql"
              theme={getMonacoTheme(resolvedTheme)}
              beforeMount={defineMonacoThemes}
              defaultValue={tab.content}
              onChange={handleEditorChange}
              onMount={handleEditorMount}
              options={{
                minimap: { enabled: false },
                fontSize: 13.5,
                lineHeight: 22,
                padding: { top: 14, bottom: 14 },
                lineNumbers: 'on',
                renderLineHighlight: 'line',
                scrollBeyondLastLine: false,
                automaticLayout: true,
                tabSize: 2,
                wordWrap: 'on',
                suggestOnTriggerCharacters: true,
                quickSuggestions: true,
                scrollbar: {
                  verticalScrollbarSize: 6,
                  horizontalScrollbarSize: 6,
                },
              }}
            />
          </div>
        </Panel>

        <PanelResizeHandle className="query-editor-resize-handle" />

        <Panel id="query-editor-results" defaultSize={35} minSize={15}>
          <div className="query-editor-result">
            <ResultPanel tabId={tabId} />
          </div>
        </Panel>
      </PanelGroup>

      <SnippetManager
        open={snippetOpen}
        onClose={() => setSnippetOpen(false)}
        onInsert={(sql) => {
          flushContentToStore()
          const next = latestContentRef.current ? `${latestContentRef.current}\n${sql}` : sql
          latestContentRef.current = next
          setHasSql(Boolean(next.trim()))
          const model = editorRef.current?.getModel?.()
          if (model && model.getValue() !== next) {
            model.setValue(next)
          }
          updateQueryContent(tab.id, next)
          setSnippetOpen(false)
        }}
      />
    </div>
  )
}

export default QueryEditor
