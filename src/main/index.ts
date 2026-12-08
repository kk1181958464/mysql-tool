import { app, BrowserWindow, Menu, Tray, clipboard, ipcMain, nativeImage, nativeTheme, session } from 'electron'
import { pathToFileURL } from 'url'
import * as fs from 'fs'
import * as path from 'path'
import { IPC } from '../shared/types/ipc-channels'
import { registerAllIPC } from './ipc/index'
import { installIpcErrorFormatting } from './utils/ipc-error'
import * as connectionManager from './services/connection-manager'
import * as localStore from './services/local-store'
import * as backupService from './services/backup'
import * as logger from './utils/logger'
import * as queryExecutor from './services/query-executor'
import { cancelMultiStatementSql } from './services/sql-script-executor'
import { initializeAppUpdater, scheduleStartupUpdateCheck } from './services/app-updater'
import { APP_NAME, WINDOW_BACKGROUND, WINDOW_THEME_SETTING_KEY } from '../shared/constants'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false
let cleanupComplete = false
let cleanupPromise: Promise<void> | null = null

async function cleanupBeforeQuit(): Promise<void> {
  if (cleanupPromise) return cleanupPromise

  cleanupPromise = (async () => {
    logger.info('App quitting, cleaning up...')
    backupService.stopScheduleRunner()

    const connectionIds = connectionManager.getActiveConnectionIds()
    for (const id of connectionIds) {
      cancelMultiStatementSql(id)
    }
    await Promise.allSettled(connectionIds.map((id) => queryExecutor.cancel(id)))

    try {
      await connectionManager.disconnectAll()
    } finally {
      localStore.closeLocalStore()
      tray?.destroy()
      tray = null
    }
  })()

  return cleanupPromise
}

const getAppIconPath = () => {
  const candidates = [
    process.platform === 'win32' ? path.join(process.resourcesPath, 'icon.ico') : '',
    path.join(process.resourcesPath, 'icon.png'),
    path.join(app.getAppPath(), 'resources', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    path.join(app.getAppPath(), 'resources', 'icon.png'),
    path.join(__dirname, '../../resources', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    path.join(__dirname, '../../resources/icon.png')
  ].filter(Boolean)

  for (const iconPath of candidates) {
    if (!fs.existsSync(iconPath)) {
      continue
    }

    const image = nativeImage.createFromPath(iconPath)
    if (!image.isEmpty()) {
      return iconPath
    }
  }

  return path.join(__dirname, '../../resources/icon.png')
}

const showAndFocusMainWindow = () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }

  if (mainWindow.isMinimized()) {
    mainWindow.restore()
  }

  mainWindow.show()
  mainWindow.focus()
}

function createTray() {
  if (tray) {
    return
  }

  try {
    const iconPath = getAppIconPath()
    const icon = nativeImage.createFromPath(iconPath)

    if (icon.isEmpty()) {
      logger.error(`Tray icon is empty: ${iconPath}`)
      return
    }

    tray = new Tray(icon)
    tray.setToolTip(APP_NAME)
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: '打开',
          click: () => showAndFocusMainWindow(),
        },
        {
          type: 'separator',
        },
        {
          label: '退出',
          click: () => {
            app.quit()
          },
        },
      ]),
    )

    tray.on('double-click', () => {
      showAndFocusMainWindow()
    })
  } catch (error) {
    logger.error('Failed to create tray', error)
  }
}

function getStartupWindowTheme(): 'light' | 'dark' {
  try {
    const saved = localStore.settings.get(WINDOW_THEME_SETTING_KEY)
    if (saved === 'light' || saved === 'dark') return saved
  } catch (error) {
    logger.warn('Failed to read window theme', error)
  }
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 700,
    backgroundColor: WINDOW_BACKGROUND[getStartupWindowTheme()],
    icon: getAppIconPath(),
    titleBarStyle: 'hidden',
    roundedCorners: true,
    thickFrame: true,
    transparent: false,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: !app.isPackaged,
      preload: path.join(__dirname, '../preload/index.js'),
    },
  })

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowedUrl = process.env.VITE_DEV_SERVER_URL
    let allowed = false
    try {
      allowed = allowedUrl
        ? new URL(url).origin === new URL(allowedUrl).origin
        : url.split('#')[0] === pathToFileURL(path.join(__dirname, '../renderer/index.html')).href
    } catch {
      allowed = false
    }
    if (!allowed) {
      event.preventDefault()
      logger.warn(`[security] Blocked renderer navigation to ${url}`)
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.on('close', (event) => {
    if (isQuitting) {
      return
    }

    event.preventDefault()
    mainWindow?.hide()
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  mainWindow.on('maximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('win:maximized', true)
  })
  mainWindow.on('unmaximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('win:maximized', false)
  })

  // 生产环境禁用 Ctrl+R / Ctrl+Shift+R / F5 刷新功能
  if (!process.env.VITE_DEV_SERVER_URL) {
    mainWindow.webContents.on('before-input-event', (event, input) => {
      if ((input.key.toLowerCase() === 'r' && (input.control || input.meta)) || input.key === 'F5') {
        event.preventDefault()
      }
    })
  }

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

process.on('uncaughtException', (error) => {
  logger.error('[main] uncaught exception', error)
})
process.on('unhandledRejection', (reason) => {
  logger.error('[main] unhandled rejection', reason)
})

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    showAndFocusMainWindow()
  })
}

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return
  logger.info('App starting...')
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => callback(permission === 'clipboard-sanitized-write'))
  localStore.init()
  connectionManager.initializeHeartbeatInterval()
  backupService.startScheduleRunner()
  installIpcErrorFormatting()
  registerAllIPC()
  initializeAppUpdater({
    beforeInstall: async () => {
      isQuitting = true
      await cleanupBeforeQuit()
      cleanupComplete = true
    },
  })

  // Window control IPC
  ipcMain.on(IPC.WIN_MINIMIZE, () => mainWindow?.minimize())
  ipcMain.on(IPC.WIN_MAXIMIZE, () => {
    if (mainWindow?.isMaximized()) mainWindow.unmaximize()
    else mainWindow?.maximize()
  })
  ipcMain.on(IPC.WIN_CLOSE, () => mainWindow?.close())
  ipcMain.on(IPC.WIN_HIDE_TO_TRAY, () => mainWindow?.hide())
  ipcMain.on(IPC.WIN_QUIT, () => {
    app.quit()
  })
  ipcMain.handle(IPC.WIN_IS_MAXIMIZED, () => mainWindow?.isMaximized() ?? false)
  ipcMain.handle(IPC.CLIPBOARD_WRITE_TEXT, (_event, text: unknown) => {
    if (typeof text !== 'string') throw new Error('剪贴板内容必须是文本')
    if (text.length > 64 * 1024 * 1024) throw new Error('复制内容过大')
    clipboard.writeText(text)
  })
  ipcMain.on(IPC.WIN_SET_THEME, (_event, theme: unknown) => {
    if (theme !== 'light' && theme !== 'dark') return
    mainWindow?.setBackgroundColor(WINDOW_BACKGROUND[theme])
    localStore.settings.set(WINDOW_THEME_SETTING_KEY, theme)
  })

  createWindow()
  createTray()
  scheduleStartupUpdateCheck()

  nativeTheme.on('updated', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('native-theme-changed', nativeTheme.shouldUseDarkColors)
    }
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    } else {
      showAndFocusMainWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', (event) => {
  if (cleanupComplete) return

  event.preventDefault()
  isQuitting = true
  void cleanupBeforeQuit()
    .catch((error) => {
      logger.error('Failed to clean up before quit', error)
    })
    .finally(() => {
      cleanupComplete = true
      app.quit()
    })
})
