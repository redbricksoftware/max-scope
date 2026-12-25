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
import { ConfigStore } from './config-store';
import { registerIpcHandlers } from './ipc-handlers';
import { LocalStorageProvider } from './local-storage';
import { MEDIA_PROTOCOL_SCHEME, handleMediaRequest } from './media-protocol';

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

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const devServerUrl = process.env.ELECTRON_RENDERER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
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
  const configStore = new ConfigStore(app.getPath('userData'), defaultWorkspaceDir);
  const initialSettings = await configStore.getSettingsView();
  const storage = new LocalStorageProvider(initialSettings.workspacePath);
  try {
    await storage.setWorkspaceFolder(initialSettings.workspacePath);
  } catch (error) {
    console.warn(
      `Failed to initialize workspace folder "${initialSettings.workspacePath}"; falling back to default "${defaultWorkspaceDir}".`,
      error
    );
    await storage.setWorkspaceFolder(defaultWorkspaceDir);
  }

  protocol.handle(MEDIA_PROTOCOL_SCHEME, (request) =>
    handleMediaRequest(request, (name) => storage.resolveMediaPath(name))
  );

  session.defaultSession.setPermissionRequestHandler(
    (_webContents, permission, callback, details) => {
      if (permission !== 'media') {
        callback(false);
        return;
      }
      const mediaTypes =
        details && 'mediaTypes' in details && Array.isArray(details.mediaTypes)
          ? details.mediaTypes
          : [];
      if (mediaTypes.includes('audio')) {
        callback(false);
        return;
      }
      callback(mediaTypes.length === 0 || mediaTypes.every((type) => type === 'video'));
    }
  );

  registerIpcHandlers({
    ipcMain,
    configStore,
    storage,
    dialog,
    shell,
    systemPreferences,
    platform: process.platform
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
