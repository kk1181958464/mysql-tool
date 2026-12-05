import { create } from 'zustand'
import type { DatabaseInfo, TableInfo, ColumnDetail } from '../../../shared/types/metadata'
import { api } from '../utils/ipc'

const CACHE_TTL = 30_000 // 30s
const MAX_COLUMNS_CACHE_ENTRIES = 300

// 放在模块级 Map 而非 Zustand 响应式状态中，避免每次元数据请求开始/结束广播两次无意义重渲染
const inflightRequests = new Map<string, Promise<void>>()
const dbVersions = new Map<string, number>()

interface DatabaseState {
  databases: Record<string, DatabaseInfo[]>
  tables: Record<string, TableInfo[]>
  columns: Record<string, ColumnDetail[]>
  databaseOpenStates: Record<string, boolean>
  loadingDatabases: Record<string, boolean>
  _ts: Record<string, number>
  _version: Record<string, number>
  loadDatabases: (connectionId: string, force?: boolean) => Promise<void>
  loadTables: (connectionId: string, db: string, force?: boolean) => Promise<void>
  loadColumns: (connectionId: string, db: string, table: string, force?: boolean) => Promise<void>
  isDatabaseOpen: (connectionId: string, dbName: string) => boolean
  setDatabaseOpen: (connectionId: string, dbName: string, open: boolean) => void
  toggleDatabaseOpen: (connectionId: string, dbName: string) => void
  resetDatabaseOpenStates: (connectionId?: string) => void
  clearCache: (connectionId?: string) => void
  clearDatabaseData: (connectionId: string, dbName: string) => void
}

function isFresh(ts: Record<string, number>, key: string): boolean {
  return !!ts[key] && Date.now() - ts[key] < CACHE_TTL
}

function getDbVersion(connectionId: string, db: string): number {
  return dbVersions.get(`${connectionId}:${db}`) ?? 0
}

function bumpDbVersion(connectionId: string, db: string): void {
  const key = `${connectionId}:${db}`
  dbVersions.set(key, (dbVersions.get(key) ?? 0) + 1)
}

function pruneColumnsCache(columns: Record<string, ColumnDetail[]>, ts: Record<string, number>): void {
  const keys = Object.keys(columns)
  if (keys.length <= MAX_COLUMNS_CACHE_ENTRIES) return
  keys.sort((a, b) => (ts[a] ?? 0) - (ts[b] ?? 0))
  const toDrop = keys.length - MAX_COLUMNS_CACHE_ENTRIES
  for (let i = 0; i < toDrop; i += 1) {
    delete columns[keys[i]]
    delete ts[keys[i]]
  }
}

export const useDatabaseStore = create<DatabaseState>((set, get) => ({
  databases: {},
  tables: {},
  columns: {},
  databaseOpenStates: {},
  loadingDatabases: {},
  _ts: {},
  _version: {},

  loadDatabases: async (connectionId, force) => {
    const key = `dbs:${connectionId}`
    if (!force && isFresh(get()._ts, connectionId)) return
    const inflight = inflightRequests.get(key)
    if (inflight) {
      await inflight
      return
    }

    const request = (async () => {
      const version = get()._version[connectionId] ?? 0
      set((s) => ({ loadingDatabases: { ...s.loadingDatabases, [connectionId]: true } }))
      try {
        const dbs = await api.meta.databases(connectionId)
        if ((get()._version[connectionId] ?? 0) !== version) return
        set((s) => ({
          databases: { ...s.databases, [connectionId]: dbs },
          _ts: { ...s._ts, [connectionId]: Date.now() },
        }))
      } finally {
        if ((get()._version[connectionId] ?? 0) === version) {
          set((s) => ({ loadingDatabases: { ...s.loadingDatabases, [connectionId]: false } }))
        }
      }
    })()

    inflightRequests.set(key, request)
    try {
      await request
    } finally {
      if (inflightRequests.get(key) === request) {
        inflightRequests.delete(key)
      }
    }
  },

  loadTables: async (connectionId, db, force) => {
    const key = `${connectionId}:${db}`
    const inflightKey = `tables:${key}`
    if (!force && isFresh(get()._ts, key)) return
    const inflight = inflightRequests.get(inflightKey)
    if (inflight) {
      await inflight
      return
    }

    const request = (async () => {
      const version = get()._version[connectionId] ?? 0
      const dbVer = getDbVersion(connectionId, db)
      const tbls = await api.meta.tables(connectionId, db)
      if ((get()._version[connectionId] ?? 0) !== version || getDbVersion(connectionId, db) !== dbVer) return
      set((s) => ({
        tables: { ...s.tables, [key]: tbls },
        _ts: { ...s._ts, [key]: Date.now() },
      }))
    })()

    inflightRequests.set(inflightKey, request)
    try {
      await request
    } finally {
      if (inflightRequests.get(inflightKey) === request) {
        inflightRequests.delete(inflightKey)
      }
    }
  },

  loadColumns: async (connectionId, db, table, force) => {
    const key = `${connectionId}:${db}:${table}`
    const inflightKey = `columns:${key}`
    if (!force && isFresh(get()._ts, key)) return
    const inflight = inflightRequests.get(inflightKey)
    if (inflight) {
      await inflight
      return
    }

    const request = (async () => {
      const version = get()._version[connectionId] ?? 0
      const dbVer = getDbVersion(connectionId, db)
      const cols = await api.meta.columns(connectionId, db, table)
      if ((get()._version[connectionId] ?? 0) !== version || getDbVersion(connectionId, db) !== dbVer) return
      set((s) => {
        const columns = { ...s.columns, [key]: cols }
        const _ts = { ...s._ts, [key]: Date.now() }
        pruneColumnsCache(columns, _ts)
        return { columns, _ts }
      })
    })()

    inflightRequests.set(inflightKey, request)
    try {
      await request
    } finally {
      if (inflightRequests.get(inflightKey) === request) {
        inflightRequests.delete(inflightKey)
      }
    }
  },

  isDatabaseOpen: (connectionId, dbName) => {
    const key = `${connectionId}:${dbName}`
    const state = get().databaseOpenStates[key]
    return state === true
  },

  setDatabaseOpen: (connectionId, dbName, open) => {
    const key = `${connectionId}:${dbName}`
    set((s) => ({
      databaseOpenStates: { ...s.databaseOpenStates, [key]: open },
    }))
  },

  toggleDatabaseOpen: (connectionId, dbName) => {
    const key = `${connectionId}:${dbName}`
    const isCurrentlyOpen = get().databaseOpenStates[key] === true
    set((s) => ({
      databaseOpenStates: { ...s.databaseOpenStates, [key]: !isCurrentlyOpen },
    }))
  },

  resetDatabaseOpenStates: (connectionId) => {
    if (!connectionId) {
      set({ databaseOpenStates: {} })
      return
    }
    set((s) => {
      const databaseOpenStates = { ...s.databaseOpenStates }
      for (const key of Object.keys(databaseOpenStates)) {
        if (key.startsWith(connectionId + ':')) delete databaseOpenStates[key]
      }
      return { databaseOpenStates }
    })
  },

  clearCache: (connectionId) => {
    if (!connectionId) {
      inflightRequests.clear()
      dbVersions.clear()
      set((s) => {
        const _version = { ...s._version }
        const ids = new Set<string>()
        Object.keys(s.databases).forEach((id) => ids.add(id))
        Object.keys(s.loadingDatabases).forEach((id) => ids.add(id))
        Object.keys(s._version).forEach((id) => ids.add(id))
        ids.forEach((id) => {
          _version[id] = (_version[id] ?? 0) + 1
        })
        return { databases: {}, tables: {}, columns: {}, databaseOpenStates: {}, loadingDatabases: {}, _ts: {}, _version }
      })
      return
    }
    for (const k of Array.from(inflightRequests.keys())) {
      if (k === `dbs:${connectionId}` || k.startsWith(`tables:${connectionId}:`) || k.startsWith(`columns:${connectionId}:`)) {
        inflightRequests.delete(k)
      }
    }
    for (const k of Array.from(dbVersions.keys())) {
      if (k.startsWith(connectionId + ':')) dbVersions.delete(k)
    }
    set((s) => {
      const databases = { ...s.databases }
      const tables = { ...s.tables }
      const columns = { ...s.columns }
      const databaseOpenStates = { ...s.databaseOpenStates }
      const _ts = { ...s._ts }
      const loadingDatabases = { ...s.loadingDatabases }
      const _version = { ...s._version }
      delete databases[connectionId]
      delete _ts[connectionId]
      delete loadingDatabases[connectionId]
      _version[connectionId] = (_version[connectionId] ?? 0) + 1
      for (const k of Object.keys(databaseOpenStates)) {
        if (k.startsWith(connectionId + ':')) delete databaseOpenStates[k]
      }
      for (const k of Object.keys(tables)) {
        if (k.startsWith(connectionId + ':')) { delete tables[k]; delete _ts[k] }
      }
      for (const k of Object.keys(columns)) {
        if (k.startsWith(connectionId + ':')) { delete columns[k]; delete _ts[k] }
      }
      return { databases, tables, columns, databaseOpenStates, loadingDatabases, _ts, _version }
    })
  },

  clearDatabaseData: (connectionId, dbName) => {
    const tableKey = `${connectionId}:${dbName}`
    bumpDbVersion(connectionId, dbName)
    inflightRequests.delete(`tables:${tableKey}`)
    for (const k of Array.from(inflightRequests.keys())) {
      if (k.startsWith(`columns:${tableKey}:`)) inflightRequests.delete(k)
    }
    set((s) => {
      const tables = { ...s.tables }
      const columns = { ...s.columns }
      const databaseOpenStates = { ...s.databaseOpenStates }
      const _ts = { ...s._ts }

      delete tables[tableKey]
      delete databaseOpenStates[tableKey]
      delete _ts[tableKey]

      for (const k of Object.keys(columns)) {
        if (k.startsWith(tableKey + ':')) {
          delete columns[k]
          delete _ts[k]
        }
      }

      return { tables, columns, databaseOpenStates, _ts }
    })
  },
}))
