import Database from 'better-sqlite3'
import { app } from 'electron'
import * as path from 'path'
import * as logger from '../utils/logger'
import { encryptPassword, decryptPassword, isEncryptedSecret } from '../utils/crypto'
import { isInlineKey } from '../utils/connection-secrets'
import type { ConnectionConfig, ConnectionSavePayload } from '../../shared/types/connection'
import type { QueryHistoryItem, Snippet } from '../../shared/types/query'
import type { BackupRecord, BackupSchedule } from '../../shared/types/table-design'

let db: Database.Database

const pendingHistoryQueue: Array<Omit<QueryHistoryItem, 'id'>> = []
let historyFlushTimer: NodeJS.Timeout | null = null
const HISTORY_FLUSH_DELAY_MS = 200
const HISTORY_FLUSH_MAX_BACKOFF_MS = 10000
const MAX_PENDING_HISTORY_QUEUE = 10000
let historyFlushDelayMs = HISTORY_FLUSH_DELAY_MS
const QUERY_HISTORY_MAX_PER_CONNECTION = 5000
const QUERY_HISTORY_SQL_TEXT_MAX_LENGTH = 20000
const QUERY_HISTORY_ERROR_MAX_LENGTH = 2000

export function init() {
  const dbPath = path.join(app.getPath('userData'), 'mysql-tool.db')
  logger.info(`Initializing local store at ${dbPath}`)
  db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('busy_timeout = 5000')
  createTables()
  migrateTables()
}

function migrateTables() {
  const connectionColumns = new Set((db.prepare('PRAGMA table_info(connections)').all() as { name: string }[]).map((c) => c.name))
  if (!connectionColumns.has('icon')) {
    db.exec("ALTER TABLE connections ADD COLUMN icon TEXT DEFAULT ''")
  }
  const backupColumns = new Set((db.prepare('PRAGMA table_info(backup_records)').all() as { name: string }[]).map((c) => c.name))
  if (!backupColumns.has('scheduleId')) {
    db.exec("ALTER TABLE backup_records ADD COLUMN scheduleId TEXT DEFAULT ''")
  }
}

function createTables() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS connections (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      groupName TEXT DEFAULT '',
      color TEXT DEFAULT '',
      icon TEXT DEFAULT '',
      host TEXT NOT NULL,
      port INTEGER DEFAULT 3306,
      user TEXT NOT NULL,
      password TEXT DEFAULT '',
      databaseName TEXT DEFAULT '',
      charset TEXT DEFAULT 'utf8mb4',
      timezone TEXT DEFAULT '+00:00',
      poolMin INTEGER DEFAULT 1,
      poolMax INTEGER DEFAULT 10,
      connectTimeout INTEGER DEFAULT 10000,
      idleTimeout INTEGER DEFAULT 60000,
      sslEnabled INTEGER DEFAULT 0,
      sslCa TEXT DEFAULT '',
      sslCert TEXT DEFAULT '',
      sslKey TEXT DEFAULT '',
      sslMode TEXT DEFAULT 'DISABLED',
      sshEnabled INTEGER DEFAULT 0,
      sshHost TEXT DEFAULT '',
      sshPort INTEGER DEFAULT 22,
      sshUser TEXT DEFAULT '',
      sshPassword TEXT DEFAULT '',
      sshPrivateKey TEXT DEFAULT '',
      sshPassphrase TEXT DEFAULT '',
      sortOrder INTEGER DEFAULT 0,
      createdAt TEXT DEFAULT (datetime('now')),
      updatedAt TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS query_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      connectionId TEXT NOT NULL,
      databaseName TEXT DEFAULT '',
      sqlText TEXT NOT NULL,
      executionTimeMs INTEGER DEFAULT 0,
      rowCount INTEGER DEFAULT 0,
      isSuccess INTEGER DEFAULT 1,
      errorMessage TEXT DEFAULT '',
      isSlow INTEGER DEFAULT 0,
      createdAt TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS snippets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT DEFAULT '',
      sqlText TEXT NOT NULL,
      description TEXT DEFAULT '',
      createdAt TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );
    CREATE TABLE IF NOT EXISTS backup_records (
      id TEXT PRIMARY KEY,
      connectionId TEXT NOT NULL,
      databaseName TEXT DEFAULT '',
      backupType TEXT DEFAULT 'full',
      filePath TEXT NOT NULL,
      fileSize INTEGER DEFAULT 0,
      isCompressed INTEGER DEFAULT 0,
      isEncrypted INTEGER DEFAULT 0,
      status TEXT DEFAULT 'running',
      createdAt TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS backup_schedules (
      id TEXT PRIMARY KEY,
      connectionId TEXT NOT NULL,
      databaseName TEXT DEFAULT '',
      cronExpression TEXT NOT NULL,
      backupType TEXT DEFAULT 'full',
      compress INTEGER DEFAULT 0,
      retentionDays INTEGER DEFAULT 30,
      isActive INTEGER DEFAULT 1,
      lastRun TEXT,
      createdAt TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_query_history_connection_id_id ON query_history(connectionId, id);
    CREATE INDEX IF NOT EXISTS idx_query_history_conn_created ON query_history(connectionId, createdAt);
  `)
}

function boolToInt(v: boolean): number { return v ? 1 : 0 }
function intToBool(v: number): boolean { return v === 1 }

function flushPendingHistory(): void {
  if (pendingHistoryQueue.length === 0) return

  const batch = pendingHistoryQueue.splice(0, pendingHistoryQueue.length)
  try {
    const stmt = db.prepare(`INSERT INTO query_history (connectionId,databaseName,sqlText,executionTimeMs,rowCount,isSuccess,errorMessage,isSlow,createdAt) VALUES (?,?,?,?,?,?,?,?,?)`)
    const pruneThresholdStmt = db.prepare('SELECT id FROM query_history WHERE connectionId = ? ORDER BY id DESC LIMIT 1 OFFSET ?')
    const pruneStmt = db.prepare('DELETE FROM query_history WHERE connectionId = ? AND id < ?')
    const tx = db.transaction((items: Array<Omit<QueryHistoryItem, 'id'>>) => {
      const touchedConnectionIds = new Set<string>()
      for (const item of items) {
        touchedConnectionIds.add(item.connectionId)
        stmt.run(
          item.connectionId,
          item.databaseName,
          item.sqlText.slice(0, QUERY_HISTORY_SQL_TEXT_MAX_LENGTH),
          item.executionTimeMs,
          item.rowCount,
          boolToInt(item.isSuccess),
          item.errorMessage.slice(0, QUERY_HISTORY_ERROR_MAX_LENGTH),
          boolToInt(item.isSlow),
          item.createdAt || new Date().toISOString()
        )
      }
      for (const connectionId of touchedConnectionIds) {
        const threshold = pruneThresholdStmt.get(connectionId, QUERY_HISTORY_MAX_PER_CONNECTION - 1) as { id: number } | undefined
        if (threshold?.id) {
          pruneStmt.run(connectionId, threshold.id)
        }
      }
    })
    tx(batch)
    historyFlushDelayMs = HISTORY_FLUSH_DELAY_MS
  } catch (error) {
    logger.warn('Failed to flush query history queue', error)
    const availableSlots = Math.max(0, MAX_PENDING_HISTORY_QUEUE - pendingHistoryQueue.length)
    if (availableSlots > 0) {
      pendingHistoryQueue.unshift(...batch.slice(-availableSlots))
    }
    historyFlushDelayMs = Math.min(historyFlushDelayMs * 2, HISTORY_FLUSH_MAX_BACKOFF_MS)
  }
}

function scheduleHistoryFlush(): void {
  if (historyFlushTimer) return

  historyFlushTimer = setTimeout(() => {
    historyFlushTimer = null
    flushPendingHistory()
    if (pendingHistoryQueue.length > 0) {
      scheduleHistoryFlush()
    }
  }, historyFlushDelayMs)
}

export function flushLocalStoreQueues(): void {
  if (historyFlushTimer) {
    clearTimeout(historyFlushTimer)
    historyFlushTimer = null
  }
  flushPendingHistory()
}

export function closeLocalStore(): void {
  flushLocalStoreQueues()
  if (db && db.open) {
    try {
      db.close()
    } catch (error) {
      logger.warn('Failed to close local store', error)
    }
  }
}

function safeDecrypt(value: string, id: string): string {
  if (!value) return ''
  try {
    return decryptPassword(value)
  } catch (err) {
    logger.warn(`[local-store] 无法解密连接 ${id} 的已保存凭据，需要重新输入：${(err as Error).message}`)
    return ''
  }
}

function safeDecryptInlineSecret(value: string, id: string): string {
  if (!value) return ''
  if (!isEncryptedSecret(value)) return value
  return safeDecrypt(value, id)
}

function encryptInlineSecret(value: string): string {
  if (!value) return ''
  return isInlineKey(value) ? encryptPassword(value) : value
}

function rowToConnection(row: any): ConnectionConfig {
  return {
    ...row,
    icon: row.icon ?? '',
    password: safeDecrypt(row.password, row.id),
    sshPassword: safeDecrypt(row.sshPassword, row.id),
    sshPassphrase: safeDecrypt(row.sshPassphrase, row.id),
    sshPrivateKey: safeDecryptInlineSecret(row.sshPrivateKey ?? '', row.id),
    sslKey: safeDecryptInlineSecret(row.sslKey ?? '', row.id),
    sslEnabled: intToBool(row.sslEnabled),
    sshEnabled: intToBool(row.sshEnabled),
  }
}

export const connections = {
  getAll(): ConnectionConfig[] {
    return db.prepare('SELECT * FROM connections ORDER BY sortOrder, name').all().map(rowToConnection)
  },
  getById(id: string): ConnectionConfig | undefined {
    const row = db.prepare('SELECT * FROM connections WHERE id = ?').get(id) as Record<string, unknown> | undefined
    return row ? rowToConnection(row) : undefined
  },
  save(conn: ConnectionSavePayload) {
    const now = new Date().toISOString()
    const stmt = db.prepare(`
      INSERT INTO connections (id,name,groupName,color,icon,host,port,user,password,databaseName,charset,timezone,poolMin,poolMax,connectTimeout,idleTimeout,sslEnabled,sslCa,sslCert,sslKey,sslMode,sshEnabled,sshHost,sshPort,sshUser,sshPassword,sshPrivateKey,sshPassphrase,sortOrder,createdAt,updatedAt)
      VALUES (@id,@name,@groupName,@color,@icon,@host,@port,@user,@password,@databaseName,@charset,@timezone,@poolMin,@poolMax,@connectTimeout,@idleTimeout,@sslEnabled,@sslCa,@sslCert,@sslKey,@sslMode,@sshEnabled,@sshHost,@sshPort,@sshUser,@sshPassword,@sshPrivateKey,@sshPassphrase,@sortOrder,@createdAt,@updatedAt)
      ON CONFLICT(id) DO UPDATE SET name=@name,groupName=@groupName,color=@color,icon=@icon,host=@host,port=@port,user=@user,password=@password,databaseName=@databaseName,charset=@charset,timezone=@timezone,poolMin=@poolMin,poolMax=@poolMax,connectTimeout=@connectTimeout,idleTimeout=@idleTimeout,sslEnabled=@sslEnabled,sslCa=@sslCa,sslCert=@sslCert,sslKey=@sslKey,sslMode=@sslMode,sshEnabled=@sshEnabled,sshHost=@sshHost,sshPort=@sshPort,sshUser=@sshUser,sshPassword=@sshPassword,sshPrivateKey=@sshPrivateKey,sshPassphrase=@sshPassphrase,sortOrder=@sortOrder,updatedAt=@updatedAt
    `)
    stmt.run({
      ...conn,
      password: encryptPassword(conn.password),
      sshPassword: encryptPassword(conn.sshPassword),
      sshPassphrase: encryptPassword(conn.sshPassphrase),
      sshPrivateKey: encryptInlineSecret(conn.sshPrivateKey),
      sslKey: encryptInlineSecret(conn.sslKey),
      sslEnabled: boolToInt(conn.sslEnabled),
      sshEnabled: boolToInt(conn.sshEnabled),
      createdAt: now,
      updatedAt: now,
    })
  },
  delete(id: string) {
    for (let i = pendingHistoryQueue.length - 1; i >= 0; i -= 1) {
      if (pendingHistoryQueue[i].connectionId === id) {
        pendingHistoryQueue.splice(i, 1)
      }
    }
    db.transaction(() => {
      db.prepare('DELETE FROM connections WHERE id = ?').run(id)
      db.prepare('DELETE FROM query_history WHERE connectionId = ?').run(id)
      db.prepare('DELETE FROM backup_records WHERE connectionId = ?').run(id)
      db.prepare('DELETE FROM backup_schedules WHERE connectionId = ?').run(id)
    })()
  },
}

export const queryHistory = {
  getByConnection(connectionId: string, limit = 100, offset = 0): QueryHistoryItem[] {
    if (pendingHistoryQueue.some((item) => item.connectionId === connectionId)) {
      flushPendingHistory()
    }
    return db.prepare('SELECT * FROM query_history WHERE connectionId = ? ORDER BY id DESC LIMIT ? OFFSET ?')
      .all(connectionId, limit, offset)
      .map((r: any) => ({ ...r, isSuccess: intToBool(r.isSuccess), isSlow: intToBool(r.isSlow) }))
  },
  save(item: Omit<QueryHistoryItem, 'id'>) {
    if (pendingHistoryQueue.length >= MAX_PENDING_HISTORY_QUEUE) {
      pendingHistoryQueue.shift()
    }
    pendingHistoryQueue.push(item)
    scheduleHistoryFlush()
  },
  clearByConnection(connectionId: string) {
    for (let i = pendingHistoryQueue.length - 1; i >= 0; i -= 1) {
      if (pendingHistoryQueue[i].connectionId === connectionId) {
        pendingHistoryQueue.splice(i, 1)
      }
    }
    db.prepare('DELETE FROM query_history WHERE connectionId = ?').run(connectionId)
  },
}

export const snippets = {
  getAll(): Snippet[] {
    return db.prepare('SELECT * FROM snippets ORDER BY name').all() as Snippet[]
  },
  save(s: Snippet) {
    db.prepare(`INSERT INTO snippets (id,name,category,sqlText,description,createdAt) VALUES (@id,@name,@category,@sqlText,@description,@createdAt) ON CONFLICT(id) DO UPDATE SET name=@name,category=@category,sqlText=@sqlText,description=@description`)
      .run({ ...s, createdAt: s.createdAt || new Date().toISOString() })
  },
  delete(id: string) {
    db.prepare('DELETE FROM snippets WHERE id = ?').run(id)
  },
}

export const settings = {
  get(key: string): string | null {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
    return row ? row.value : null
  },
  set(key: string, value: string) {
    db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=?').run(key, value, value)
  },
}

export const backupRecords = {
  getByConnection(connectionId: string): BackupRecord[] {
    return db.prepare('SELECT * FROM backup_records WHERE connectionId = ? ORDER BY createdAt DESC')
      .all(connectionId)
      .map((r: any) => ({ ...r, scheduleId: r.scheduleId || undefined, isCompressed: intToBool(r.isCompressed), isEncrypted: intToBool(r.isEncrypted) }))
  },
  save(r: BackupRecord) {
    db.prepare(`INSERT INTO backup_records (id,connectionId,databaseName,backupType,filePath,fileSize,isCompressed,isEncrypted,status,createdAt,scheduleId) VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET fileSize=?,status=?`)
      .run(r.id, r.connectionId, r.databaseName, r.backupType, r.filePath, r.fileSize, boolToInt(r.isCompressed), boolToInt(r.isEncrypted), r.status, r.createdAt, r.scheduleId || '', r.fileSize, r.status)
  },
  delete(id: string) {
    db.prepare('DELETE FROM backup_records WHERE id = ?').run(id)
  },
  markStaleRunningFailed() {
    db.prepare("UPDATE backup_records SET status = 'failed' WHERE status = 'running'").run()
  },
}

export const backupSchedules = {
  getAllActive(): BackupSchedule[] {
    return db.prepare('SELECT * FROM backup_schedules WHERE isActive = 1 ORDER BY createdAt DESC')
      .all()
      .map((r: any) => ({ ...r, compress: intToBool(r.compress), isActive: intToBool(r.isActive) }))
  },
  getByConnection(connectionId: string): BackupSchedule[] {
    return db.prepare('SELECT * FROM backup_schedules WHERE connectionId = ? ORDER BY createdAt DESC')
      .all(connectionId)
      .map((r: any) => ({ ...r, compress: intToBool(r.compress), isActive: intToBool(r.isActive) }))
  },
  save(s: BackupSchedule) {
    db.prepare(`INSERT INTO backup_schedules (id,connectionId,databaseName,cronExpression,backupType,compress,retentionDays,isActive,lastRun,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET cronExpression=?,backupType=?,compress=?,retentionDays=?,isActive=?,lastRun=?`)
      .run(s.id, s.connectionId, s.databaseName, s.cronExpression, s.backupType, boolToInt(s.compress), s.retentionDays, boolToInt(s.isActive), s.lastRun, s.createdAt || new Date().toISOString(), s.cronExpression, s.backupType, boolToInt(s.compress), s.retentionDays, boolToInt(s.isActive), s.lastRun)
  },
  delete(id: string) {
    db.prepare('DELETE FROM backup_schedules WHERE id = ?').run(id)
  },
  updateLastRun(id: string, lastRun: string) {
    db.prepare('UPDATE backup_schedules SET lastRun = ? WHERE id = ?').run(lastRun, id)
  },
}
