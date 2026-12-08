import { create } from 'zustand'
import { api } from '../utils/ipc'
import { toast } from '../components/ui/Toast'
import { formatErrorSummary } from '../utils/error-info'
import {
  HEARTBEAT_SETTING_KEY,
  HEARTBEAT_TIMEOUT_SETTING_KEY,
  HEARTBEAT_CONCURRENCY_SETTING_KEY,
  HEARTBEAT_AUTOTUNE_SETTING_KEY,
  PAGINATION_MODE_SETTING_KEY,
  TABLE_ROWS_PER_PAGE_SETTING_KEY,
  normalizeHeartbeatSeconds,
  normalizeHeartbeatTimeoutMs,
  normalizeHeartbeatConcurrency,
  normalizeHeartbeatAutoTuneEnabled,
  normalizePaginationMode,
  normalizeTableRowsPerPage,
  type PaginationMode,
} from '../../../shared/constants'

export const OPEN_CONNECTION_MANAGER_EVENT = 'app:open-connection-manager'

type ThemeMode = 'light' | 'dark' | 'system'
type ResolvedTheme = 'light' | 'dark'

const getSystemTheme = (): ResolvedTheme =>
  window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'

const resolveTheme = (mode: ThemeMode): ResolvedTheme =>
  mode === 'system' ? getSystemTheme() : mode

const UI_THEME_VERSION_KEY = 'uiThemeVersion'
const CURRENT_UI_THEME_VERSION = '2'
if (localStorage.getItem(UI_THEME_VERSION_KEY) !== CURRENT_UI_THEME_VERSION) {
  localStorage.removeItem('accentColor')
  localStorage.setItem(UI_THEME_VERSION_KEY, CURRENT_UI_THEME_VERSION)
}

const savedThemeMode = (localStorage.getItem('themeMode') as ThemeMode) || 'system'
const savedAccentColor = localStorage.getItem('accentColor') || ''
const savedHeartbeatInterval = normalizeHeartbeatSeconds(localStorage.getItem(HEARTBEAT_SETTING_KEY))
const savedHeartbeatTimeoutMs = normalizeHeartbeatTimeoutMs(localStorage.getItem(HEARTBEAT_TIMEOUT_SETTING_KEY))
const savedHeartbeatConcurrency = normalizeHeartbeatConcurrency(localStorage.getItem(HEARTBEAT_CONCURRENCY_SETTING_KEY))
const savedHeartbeatAutoTuneEnabled = normalizeHeartbeatAutoTuneEnabled(localStorage.getItem(HEARTBEAT_AUTOTUNE_SETTING_KEY))
const savedRowsPerPage = normalizeTableRowsPerPage(localStorage.getItem(TABLE_ROWS_PER_PAGE_SETTING_KEY))
const savedPaginationMode = normalizePaginationMode(localStorage.getItem(PAGINATION_MODE_SETTING_KEY))

interface AppState {
  sidebarCollapsed: boolean
  selectedDatabase: string | null
  themeMode: ThemeMode
  resolvedTheme: ResolvedTheme
  accentColor: string
  heartbeatIntervalSeconds: number
  heartbeatTimeoutMs: number
  heartbeatMaxConcurrency: number
  heartbeatAutoTuneEnabled: boolean
  rowsPerPage: number
  paginationMode: PaginationMode
  toggleSidebar: () => void
  setSelectedDatabase: (db: string | null) => void
  setThemeMode: (mode: ThemeMode) => void
  setAccentColor: (color: string) => void
  setHeartbeatIntervalSeconds: (seconds: number) => Promise<void>
  setHeartbeatTimeoutMs: (timeoutMs: number) => Promise<void>
  setHeartbeatMaxConcurrency: (concurrency: number) => Promise<void>
  setHeartbeatAutoTuneEnabled: (enabled: boolean) => Promise<void>
  setRowsPerPage: (value: number) => Promise<void>
  setPaginationMode: (mode: PaginationMode) => Promise<void>
}

export const useAppStore = create<AppState>((set) => ({
  sidebarCollapsed: false,
  selectedDatabase: null,
  themeMode: savedThemeMode,
  resolvedTheme: resolveTheme(savedThemeMode),
  accentColor: savedAccentColor,
  heartbeatIntervalSeconds: savedHeartbeatInterval,
  heartbeatTimeoutMs: savedHeartbeatTimeoutMs,
  heartbeatMaxConcurrency: savedHeartbeatConcurrency,
  heartbeatAutoTuneEnabled: savedHeartbeatAutoTuneEnabled,
  rowsPerPage: savedRowsPerPage,
  paginationMode: savedPaginationMode,
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setSelectedDatabase: (selectedDatabase) => set({ selectedDatabase }),
  setThemeMode: (mode) => {
    localStorage.setItem('themeMode', mode)
    set({ themeMode: mode, resolvedTheme: resolveTheme(mode) })
  },
  setAccentColor: (color) => {
    localStorage.setItem('accentColor', color)
    set({ accentColor: color })
  },
  setHeartbeatIntervalSeconds: async (seconds) => {
    const normalized = normalizeHeartbeatSeconds(seconds)
    localStorage.setItem(HEARTBEAT_SETTING_KEY, String(normalized))
    set({ heartbeatIntervalSeconds: normalized })
    try {
      await api.store.saveSettings(HEARTBEAT_SETTING_KEY, String(normalized))
    } catch (error) {
      toast.error(formatErrorSummary(error, '设置保存失败'))
    }
  },
  setHeartbeatTimeoutMs: async (timeoutMs) => {
    const normalized = normalizeHeartbeatTimeoutMs(timeoutMs)
    localStorage.setItem(HEARTBEAT_TIMEOUT_SETTING_KEY, String(normalized))
    set({ heartbeatTimeoutMs: normalized })
    try {
      await api.store.saveSettings(HEARTBEAT_TIMEOUT_SETTING_KEY, String(normalized))
    } catch (error) {
      toast.error(formatErrorSummary(error, '设置保存失败'))
    }
  },
  setHeartbeatMaxConcurrency: async (concurrency) => {
    const normalized = normalizeHeartbeatConcurrency(concurrency)
    localStorage.setItem(HEARTBEAT_CONCURRENCY_SETTING_KEY, String(normalized))
    set({ heartbeatMaxConcurrency: normalized })
    try {
      await api.store.saveSettings(HEARTBEAT_CONCURRENCY_SETTING_KEY, String(normalized))
    } catch (error) {
      toast.error(formatErrorSummary(error, '设置保存失败'))
    }
  },
  setHeartbeatAutoTuneEnabled: async (enabled) => {
    const normalized = normalizeHeartbeatAutoTuneEnabled(enabled)
    localStorage.setItem(HEARTBEAT_AUTOTUNE_SETTING_KEY, String(normalized))
    set({ heartbeatAutoTuneEnabled: normalized })
    try {
      await api.store.saveSettings(HEARTBEAT_AUTOTUNE_SETTING_KEY, String(normalized))
    } catch (error) {
      toast.error(formatErrorSummary(error, '设置保存失败'))
    }
  },
  setRowsPerPage: async (value) => {
    const normalized = normalizeTableRowsPerPage(value)
    localStorage.setItem(TABLE_ROWS_PER_PAGE_SETTING_KEY, String(normalized))
    set({ rowsPerPage: normalized })
    try {
      await api.store.saveSettings(TABLE_ROWS_PER_PAGE_SETTING_KEY, String(normalized))
    } catch (error) {
      toast.error(formatErrorSummary(error, '设置保存失败'))
    }
  },
  setPaginationMode: async (mode) => {
    const normalized = normalizePaginationMode(mode)
    localStorage.setItem(PAGINATION_MODE_SETTING_KEY, normalized)
    set({ paginationMode: normalized })
    try {
      await api.store.saveSettings(PAGINATION_MODE_SETTING_KEY, normalized)
    } catch (error) {
      toast.error(formatErrorSummary(error, '设置保存失败'))
    }
  },
}))

void (async () => {
  try {
    const [
      savedInterval,
      savedTimeout,
      savedConcurrency,
      savedAutoTune,
      savedRows,
      savedPagination,
    ] = await Promise.all([
      api.store.getSettings(HEARTBEAT_SETTING_KEY).catch(() => null),
      api.store.getSettings(HEARTBEAT_TIMEOUT_SETTING_KEY).catch(() => null),
      api.store.getSettings(HEARTBEAT_CONCURRENCY_SETTING_KEY).catch(() => null),
      api.store.getSettings(HEARTBEAT_AUTOTUNE_SETTING_KEY).catch(() => null),
      api.store.getSettings(TABLE_ROWS_PER_PAGE_SETTING_KEY).catch(() => null),
      api.store.getSettings(PAGINATION_MODE_SETTING_KEY).catch(() => null),
    ])

    const patch: Partial<AppState> = {}
    const persistTasks: Promise<unknown>[] = []

    const syncSetting = <T extends string | number | boolean>(
      key: string,
      saved: string | null,
      fallback: T,
      normalize: (v: unknown) => T,
      apply: (v: T) => void,
    ) => {
      if (saved === null) {
        localStorage.setItem(key, String(fallback))
        apply(fallback)
        persistTasks.push(api.store.saveSettings(key, String(fallback)).catch(() => {}))
      } else {
        const normalized = normalize(saved)
        localStorage.setItem(key, String(normalized))
        apply(normalized)
        if (String(normalized) !== saved) {
          persistTasks.push(api.store.saveSettings(key, String(normalized)).catch(() => {}))
        }
      }
    }

    syncSetting(HEARTBEAT_SETTING_KEY, savedInterval, savedHeartbeatInterval, normalizeHeartbeatSeconds, (v) => { patch.heartbeatIntervalSeconds = v })
    syncSetting(HEARTBEAT_TIMEOUT_SETTING_KEY, savedTimeout, savedHeartbeatTimeoutMs, normalizeHeartbeatTimeoutMs, (v) => { patch.heartbeatTimeoutMs = v })
    syncSetting(HEARTBEAT_CONCURRENCY_SETTING_KEY, savedConcurrency, savedHeartbeatConcurrency, normalizeHeartbeatConcurrency, (v) => { patch.heartbeatMaxConcurrency = v })
    syncSetting(HEARTBEAT_AUTOTUNE_SETTING_KEY, savedAutoTune, savedHeartbeatAutoTuneEnabled, normalizeHeartbeatAutoTuneEnabled, (v) => { patch.heartbeatAutoTuneEnabled = v })
    syncSetting(TABLE_ROWS_PER_PAGE_SETTING_KEY, savedRows, savedRowsPerPage, normalizeTableRowsPerPage, (v) => { patch.rowsPerPage = v })
    syncSetting(PAGINATION_MODE_SETTING_KEY, savedPagination, savedPaginationMode, normalizePaginationMode, (v) => { patch.paginationMode = v })

    useAppStore.setState(patch)
    if (persistTasks.length) {
      await Promise.allSettled(persistTasks)
    }
  } catch (error) {
    if (import.meta.env.DEV) console.warn('[app.store] load settings failed', error)
  }
})()

// Listen for system theme changes
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  const { themeMode } = useAppStore.getState()
  if (themeMode === 'system') {
    useAppStore.setState({ resolvedTheme: getSystemTheme() })
  }
})
