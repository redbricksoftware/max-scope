import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  BrowserWindow,
  app,
  dialog,
  ipcMain,
  protocol,
  session,
  shell,
  systemPreferences
} from 'electron';
import { resolveSupportedLocale } from '@shared/i18n';
import { ConfigStore } from './config-store';
import { registerIpcHandlers } from './ipc-handlers';
import { LocalStorageProvider } from './local-storage';
import { MEDIA_PROTOCOL_SCHEME, handleMediaRequest } from './media-protocol';
import {
  buildCspHeader,
  createMediaPermissionHandler,
  createWindowOpenHandler,
  isAllowedAppNavigation
} from './security';

app.setName('Max-Scope');

// Custom schemes must be registered as privileged before Electron's ready event.
protocol.registerSchemesAsPrivileged([
  {
    scheme: MEDIA_PROTOCOL_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true
    }
  }
]);

const devIconPath = join(__dirname, '../../build/icon.png');
const windowIcon = !app.isPackaged && existsSync(devIconPath) ? devIconPath : undefined;

function createMainWindow(): BrowserWindow {
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 680,
    title: 'Max-Scope',
    ...(windowIcon ? { icon: windowIcon } : {}),
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.on('ready-to-show', () => {
    mainWindow.show();
  });

  const devServerUrl = process.env.ELECTRON_RENDERER_URL;
  const prodIndexPath = join(__dirname, '../renderer/index.html');

  mainWindow.webContents.setWindowOpenHandler(
    createWindowOpenHandler((url) => {
      void shell.openExternal(url);
    })
  );

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isAllowedAppNavigation(targetUrl, { devServerUrl, prodIndexPath })) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });

  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    void mainWindow.loadFile(prodIndexPath);
  }

  return mainWindow;
}

void app.whenReady().then(async () => {
  if (process.platform === 'darwin') {
    app.setAboutPanelOptions({
      applicationName: 'Max-Scope',
      applicationVersion: app.getVersion(),
      copyright: 'Copyright © 2026 RedBrick Software, Inc.'
    });
    if (windowIcon && app.dock) {
      app.dock.setIcon(windowIcon);
    }
  }

  const defaultWorkspaceDir = join(app.getPath('documents'), 'Max-Scope');
  const osLocale = resolveSupportedLocale(
    typeof app.getLocale === 'function' ? app.getLocale() : 'en'
  );
  const configStore = new ConfigStore(
    app.getPath('userData'),
    defaultWorkspaceDir,
    undefined,
    Date.now,
    osLocale
  );
  const initialSettings = await configStore.getSettingsView();
  let stopAccessingWorkspace: (() => void) | undefined;
  const activateSecurityScopedBookmark = (bookmark?: string): void => {
    if (stopAccessingWorkspace) {
      stopAccessingWorkspace();
      stopAccessingWorkspace = undefined;
    }
    if (
      process.mas &&
      bookmark &&
      typeof app.startAccessingSecurityScopedResource === 'function'
    ) {
      try {
        const stop = app.startAccessingSecurityScopedResource(bookmark);
        stopAccessingWorkspace = () => {
          stop();
        };
      } catch (error) {
        console.warn('Failed to restore security-scoped bookmark for workspace folder.', error);
      }
    }
  };

  const savedBookmark = await configStore.getWorkspaceBookmark();
  activateSecurityScopedBookmark(savedBookmark ?? undefined);

  const storage = new LocalStorageProvider(initialSettings.workspacePath);
  try {
    await storage.setWorkspaceFolder(initialSettings.workspacePath);
  } catch (error) {
    console.warn(
      `Failed to initialize workspace folder "${initialSettings.workspacePath}"; falling back to default "${defaultWorkspaceDir}".`,
      error
    );
    await storage.setWorkspaceFolder(defaultWorkspaceDir);
    await configStore.setWorkspaceFolder(defaultWorkspaceDir).catch(() => undefined);
  }

  const cspHeader = buildCspHeader(Boolean(process.env.ELECTRON_RENDERER_URL));
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [cspHeader]
      }
    });
  });

  protocol.handle(MEDIA_PROTOCOL_SCHEME, (request) =>
    handleMediaRequest(request, (name) => storage.resolveMediaPath(name))
  );

  session.defaultSession.setPermissionRequestHandler(createMediaPermissionHandler());

  registerIpcHandlers({
    ipcMain,
    configStore,
    storage,
    dialog,
    shell,
    systemPreferences,
    platform: process.platform,
    isMas: Boolean(process.mas),
    onWorkspaceBookmark: activateSecurityScopedBookmark
  });

  app.on('will-quit', () => {
    if (stopAccessingWorkspace) {
      stopAccessingWorkspace();
      stopAccessingWorkspace = undefined;
    }
  });

  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
