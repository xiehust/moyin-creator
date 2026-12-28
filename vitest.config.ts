import { defineConfig } from 'vitest/config';
import path from 'node:path';
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@opencut/ai-core': path.resolve(__dirname, './src/packages/ai-core'),
      // 前端测试直接加载 server 应用，用源码避免依赖预先构建的 dist
      '@moyin/shared-types': path.resolve(__dirname, './shared-types/src/index.ts'),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['src/test-setup.ts'],
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
});
