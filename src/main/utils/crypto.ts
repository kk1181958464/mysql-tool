import { app, safeStorage } from 'electron'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import * as fs from 'node:fs'
import { homedir, hostname } from 'node:os'
import * as path from 'node:path'

/**
 * 加密前缀标识：
 * - 'safe:' — Electron safeStorage 系统密钥环加密
 * - 'aes2:' — AES-256-GCM 降级加密（使用持久化随机密钥文件）
 * - 'aes:'  — 旧版 AES-256-GCM 降级加密（仅解密兼容）
 * - 'b64:'  — 旧版 Base64（仅解密兼容，不再用于新加密）
 */
const SAFE_PREFIX = 'safe:'
const AES_V2_PREFIX = 'aes2:'
const AES_PREFIX = 'aes:'
const LEGACY_PREFIX = 'b64:'
const FALLBACK_KEY_FILE = '.kmysql-fallback.key'

let cachedRandomKey: Buffer | null = null

/** 旧版机器特征派生密钥（仅用于解密历史 aes: 密文） */
function deriveLegacyFallbackKey(): Buffer {
  const material = `mysql-tool::${hostname()}::${homedir()}::fallback-key`
  return createHash('sha256').update(material).digest()
}

/** 持久化在 userData 中的随机 256-bit 降级密钥 */
function getRandomFallbackKey(): Buffer {
  if (cachedRandomKey) return cachedRandomKey
  try {
    const dir = app?.getPath?.('userData')
    if (dir) {
      const keyPath = path.join(dir, FALLBACK_KEY_FILE)
      if (fs.existsSync(keyPath)) {
        const raw = fs.readFileSync(keyPath)
        if (raw.length === 32) {
          cachedRandomKey = raw
          return cachedRandomKey
        }
      }
      const key = randomBytes(32)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(keyPath, key, { mode: 0o600 })
      cachedRandomKey = key
      return cachedRandomKey
    }
  } catch {
    // 降级到旧派生密钥
  }
  return deriveLegacyFallbackKey()
}

function aesEncryptWithKey(plain: string, key: Buffer, prefix: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  // 格式: iv(12) + tag(16) + ciphertext
  return prefix + Buffer.concat([iv, tag, encrypted]).toString('base64')
}

function aesDecryptWithKey(data: string, key: Buffer, prefix: string): string {
  const buf = Buffer.from(data.slice(prefix.length), 'base64')
  if (buf.length < 28) {
    throw new Error('密文格式损坏，无法解密')
  }
  const iv = buf.subarray(0, 12)
  const tag = buf.subarray(12, 28)
  const encrypted = buf.subarray(28)
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8')
}

export function isEncryptedSecret(value: string): boolean {
  return (
    value.startsWith(SAFE_PREFIX) ||
    value.startsWith(AES_V2_PREFIX) ||
    value.startsWith(AES_PREFIX) ||
    value.startsWith(LEGACY_PREFIX)
  )
}

export function encryptPassword(plain: string): string {
  if (!plain) return ''
  if (safeStorage?.isEncryptionAvailable?.()) {
    return SAFE_PREFIX + safeStorage.encryptString(plain).toString('base64')
  }
  console.warn('[crypto] safeStorage 不可用，使用 AES-256-GCM 降级加密')
  return aesEncryptWithKey(plain, getRandomFallbackKey(), AES_V2_PREFIX)
}

export function decryptPassword(encrypted: string): string {
  if (!encrypted) return ''
  if (encrypted.startsWith(SAFE_PREFIX)) {
    if (!safeStorage?.isEncryptionAvailable?.()) {
      throw new Error('系统安全存储不可用，无法解密已保存凭据')
    }
    return safeStorage.decryptString(Buffer.from(encrypted.slice(SAFE_PREFIX.length), 'base64'))
  }
  if (encrypted.startsWith(AES_V2_PREFIX)) {
    return aesDecryptWithKey(encrypted, getRandomFallbackKey(), AES_V2_PREFIX)
  }
  if (encrypted.startsWith(AES_PREFIX)) {
    return aesDecryptWithKey(encrypted, deriveLegacyFallbackKey(), AES_PREFIX)
  }
  if (encrypted.startsWith(LEGACY_PREFIX)) {
    return Buffer.from(encrypted.slice(LEGACY_PREFIX.length), 'base64').toString('utf-8')
  }
  // 向后兼容旧版未带 safe: 前缀的 safeStorage 数据
  if (safeStorage?.isEncryptionAvailable?.()) {
    return safeStorage.decryptString(Buffer.from(encrypted, 'base64'))
  }
  // 兼容旧版明文存储
  return encrypted
}
