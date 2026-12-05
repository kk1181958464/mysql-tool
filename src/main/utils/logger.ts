import { app } from 'electron'
import * as fs from 'node:fs'
import * as path from 'node:path'

const MAX_LOG_BYTES = 5 * 1024 * 1024 // 5MB
let logFilePath: string | null = null
let logDirReady = false

const timestamp = () => new Date().toISOString()

function resolveLogFile(): string | null {
  if (logFilePath) return logFilePath
  try {
    if (!app || !app.isPackaged) return null
    const dir = app.getPath('logs')
    if (!logDirReady) {
      fs.mkdirSync(dir, { recursive: true })
      logDirReady = true
    }
    logFilePath = path.join(dir, 'main.log')
    return logFilePath
  } catch {
    return null
  }
}

function serializeArg(arg: unknown): string {
  if (arg instanceof Error) return arg.stack || arg.message
  if (typeof arg === 'string') return arg
  try {
    return JSON.stringify(arg)
  } catch {
    return String(arg)
  }
}

function appendFileLog(level: string, msg: string, args: unknown[]) {
  const file = resolveLogFile()
  if (!file) return
  try {
    try {
      const stat = fs.statSync(file)
      if (stat.size >= MAX_LOG_BYTES) {
        const backup = `${file}.1`
        try { fs.unlinkSync(backup) } catch { /* ignore */ }
        fs.renameSync(file, backup)
      }
    } catch {
      // 文件不存在时直接创建
    }
    const suffix = args.length ? ` ${args.map(serializeArg).join(' ')}` : ''
    fs.appendFileSync(file, `[${timestamp()}] [${level}] ${msg}${suffix}\n`, 'utf8')
  } catch {
    // 忽略日志写盘错误，避免影响主流程
  }
}

export const info = (msg: string, ...args: unknown[]) => {
  console.log(`[${timestamp()}] [INFO] ${msg}`, ...args)
  appendFileLog('INFO', msg, args)
}

export const warn = (msg: string, ...args: unknown[]) => {
  console.warn(`[${timestamp()}] [WARN] ${msg}`, ...args)
  appendFileLog('WARN', msg, args)
}

export const error = (msg: string, ...args: unknown[]) => {
  console.error(`[${timestamp()}] [ERROR] ${msg}`, ...args)
  appendFileLog('ERROR', msg, args)
}

export const debug = (msg: string, ...args: unknown[]) => {
  console.debug(`[${timestamp()}] [DEBUG] ${msg}`, ...args)
}
