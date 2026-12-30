import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: {
    tsconfigRaw: JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        jsx: 'react-jsx',
        useDefineForClassFields: true
      }
    })
  },
  resolve: {
    alias: {
      '@max-scope/core': resolve('packages/core/src'),
      '@shared': resolve('src/shared'),
      '@main': resolve('src/main'),
      '@renderer': resolve('src/renderer/src')
    }
  },
  test: {
    globals: false,
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: ['tests/**/*.test.{ts,tsx}'],
          exclude: ['tests/renderer/**', 'tests/e2e/desktop-workflows.e2e.test.tsx']
        }
      },
      {
        extends: true,
        test: {
          name: 'renderer',
          environment: 'jsdom',
          include: [
            'tests/renderer/**/*.test.{ts,tsx}',
            'tests/e2e/desktop-workflows.e2e.test.tsx'
          ]
        }
      }
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: [
        'packages/core/src/**/*.ts',
        'src/main/**/*.ts',
        'src/preload/**/*.ts',
        'src/shared/**/*.ts',
        'src/renderer/src/**/*.{ts,tsx}',
        'apps/mobile/src/camera/**/*.ts',
        'apps/mobile/src/storage/**/*.ts',
        'apps/mobile/src/screens/*-logic.ts',
        'apps/mobile/modules/usb-microscope/index.ts'
      ],
      exclude: [
        '**/*.d.ts',
        'src/main/index.ts',
        'src/renderer/src/main.tsx',
        'packages/core/src/index.ts',
        'packages/core/src/providers/ai.ts',
        'packages/core/src/providers/storage.ts',
        'src/shared/providers/ai.ts',
        'src/shared/providers/storage.ts',
        'src/main/ai/**/*.ts',
        'src/shared/errors.ts',
        'src/shared/model-catalog.ts',
        'src/shared/starter-quests.ts',
        'src/shared/types.ts',
        'src/shared/providers/cloud-storage.stub.ts',
        'src/shared/providers/hosted-ai.stub.ts'
      ],
      thresholds: {
        statements: 90,
        lines: 90,
        functions: 90,
        branches: 85
      }
    }
  }
});
