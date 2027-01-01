import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const MOBILE_DIR = resolve('apps/mobile');

function readJson<T = Record<string, unknown>>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, 'utf8')) as T;
}

function getPluginNames(plugins: unknown): string[] {
  if (!Array.isArray(plugins)) return [];
  return plugins
    .map((entry) => {
      if (typeof entry === 'string') return entry;
      if (Array.isArray(entry) && typeof entry[0] === 'string') return entry[0];
      return '';
    })
    .filter(Boolean);
}

describe('apps/mobile Expo configuration and branding', () => {
  it('configures app.json with Max-Scope identity, permissions, and Expo plugins', () => {
    const appJsonPath = resolve(MOBILE_DIR, 'app.json');
    expect(existsSync(appJsonPath)).toBe(true);

    const appJson = readJson<{
      expo: {
        name: string;
        slug: string;
        icon: string;
        splash?: { image?: string; backgroundColor?: string };
        ios?: {
          bundleIdentifier?: string;
          supportsTablet?: boolean;
          infoPlist?: Record<string, unknown>;
        };
        android?: {
          package?: string;
          adaptiveIcon?: { foregroundImage?: string; backgroundColor?: string };
          permissions?: string[];
        };
        plugins?: unknown[];
      };
    }>(appJsonPath);

    const { expo } = appJson;
    expect(expo.name).toBe('Max-Scope');
    expect(expo.ios?.bundleIdentifier).toBe('com.redbricksoftware.maxscope');
    expect(expo.android?.package).toBe('com.redbricksoftware.maxscope');
    expect(expo.ios?.supportsTablet).toBe(true);

    expect(typeof expo.ios?.infoPlist?.NSCameraUsageDescription).toBe('string');
    expect((expo.ios?.infoPlist?.NSCameraUsageDescription as string).length).toBeGreaterThan(0);
    expect(typeof expo.ios?.infoPlist?.NSPhotoLibraryUsageDescription).toBe('string');
    expect((expo.ios?.infoPlist?.NSPhotoLibraryUsageDescription as string).length).toBeGreaterThan(0);

    expect(expo.android?.permissions).toContain('android.permission.CAMERA');

    const pluginNames = getPluginNames(expo.plugins);
    expect(pluginNames).toContain('expo-camera');
    expect(pluginNames).toContain('expo-image-picker');
    expect(pluginNames).toContain('expo-secure-store');
  });

  it('includes Max-Scope icon, adaptive icon, and splash assets matching build/icon.png', () => {
    const sourceIcon = readFileSync(resolve('build/icon.png'));
    const assetNames = ['icon.png', 'adaptive-icon.png', 'splash-icon.png'] as const;

    for (const name of assetNames) {
      const assetPath = resolve(MOBILE_DIR, 'assets', name);
      expect(existsSync(assetPath)).toBe(true);
      expect(readFileSync(assetPath).equals(sourceIcon)).toBe(true);
    }
  });

  it('defines light science-lab palette tokens in apps/mobile/src/theme.ts', async () => {
    const { theme } = await import('../../apps/mobile/src/theme');
    expect(theme.colors.teal).toBe('#0D9488');
    expect(theme.colors.background).toBe('#F8FAFC');
    expect(theme.colors.slate).toBe('#0F172A');
    expect(theme.spacing.md).toBeGreaterThan(0);
    expect(theme.radii.md).toBeGreaterThan(0);
  });

  it('configures package.json, tsconfig.json, babel.config.js, metro.config.js, and App.tsx for the monorepo', () => {
    const pkg = readJson<{
      main?: string;
      dependencies: Record<string, string>;
    }>(resolve(MOBILE_DIR, 'package.json'));

    expect(pkg.main).toBe('index.ts');
    expect(existsSync(resolve(MOBILE_DIR, 'index.ts'))).toBe(true);
    expect(readFileSync(resolve(MOBILE_DIR, 'index.ts'), 'utf8')).toContain(
      'registerRootComponent(App)'
    );

    expect(pkg.dependencies.expo).toMatch(/^~58\./);
    expect(pkg.dependencies['react-native']).toMatch(/^0\.88\./);
    expect(pkg.dependencies.react).toBe('19.3.0');
    expect(pkg.dependencies['@max-scope/core']).toBe('workspace:*');
    for (const dep of [
      'expo-camera',
      'expo-image-picker',
      'expo-file-system',
      'expo-secure-store',
      'expo-crypto',
      'expo-sharing',
      'expo-status-bar',
      'lucide-react-native',
      'react-native-svg',
      'react-native-safe-area-context'
    ]) {
      expect(pkg.dependencies[dep]).toBeDefined();
    }

    const tsconfig = readJson<{
      extends?: string;
      compilerOptions?: {
        paths?: Record<string, string[]>;
      };
    }>(resolve(MOBILE_DIR, 'tsconfig.json'));
    expect(tsconfig.extends).toBe('expo/tsconfig.base');
    expect(tsconfig.compilerOptions?.paths?.['@max-scope/core']).toContain('../../packages/core/src');
    expect(tsconfig.compilerOptions?.paths?.['@max-scope/core/*']).toContain('../../packages/core/src/*');

    const metroConfig = readFileSync(resolve(MOBILE_DIR, 'metro.config.js'), 'utf8');
    expect(metroConfig).toContain('watchFolders');
    expect(metroConfig).toContain('nodeModulesPaths');

    expect(existsSync(resolve(MOBILE_DIR, 'babel.config.js'))).toBe(true);
    const appTsx = readFileSync(resolve(MOBILE_DIR, 'App.tsx'), 'utf8');
    expect(appTsx).toMatch(/Max-Scope|app\.openingMobile/);
  });

  it('resolves all app.json asset paths and includes native UsbMicroscope podspec and gradle files', () => {
    const appJson = readJson<{
      expo: {
        icon: string;
        splash?: { image?: string };
        android?: { adaptiveIcon?: { foregroundImage?: string } };
      };
    }>(resolve(MOBILE_DIR, 'app.json'));

    for (const relPath of [
      appJson.expo.icon,
      appJson.expo.splash?.image,
      appJson.expo.android?.adaptiveIcon?.foregroundImage
    ]) {
      expect(typeof relPath).toBe('string');
      expect(existsSync(resolve(MOBILE_DIR, relPath!))).toBe(true);
    }

    const podspecPath = resolve(MOBILE_DIR, 'modules/usb-microscope/ios/UsbMicroscope.podspec');
    const gradlePath = resolve(MOBILE_DIR, 'modules/usb-microscope/android/build.gradle');
    expect(existsSync(podspecPath)).toBe(true);
    expect(existsSync(gradlePath)).toBe(true);

    expect(readFileSync(podspecPath, 'utf8')).toContain("s.name           = 'UsbMicroscope'");
    const gradle = readFileSync(gradlePath, 'utf8');
    expect(gradle).toContain("group = 'com.redbricksoftware.maxscope.usbmicroscope'");
    expect(gradle).toContain('namespace "com.redbricksoftware.maxscope.usbmicroscope"');
  });
});
