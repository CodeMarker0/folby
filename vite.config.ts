import { defineConfig } from 'vitest/config'

const testPort = process.env.FOLBY_TEST_PORT
export default defineConfig({
  cacheDir: testPort ? 'node_modules/.vite-test-' + testPort : undefined,
  clearScreen: false,
  optimizeDeps: {
    include: [
      'mermaid/slim',
      ...[
        'flowchart',
        'sequence',
        'class',
        'state',
        'er',
        'gantt',
        'pie',
        'journey',
        'timeline',
        'mindmap',
      ].map((type) => '@mermaid-js/diagram-' + type),
    ],
  },
  server: {
    port: 15298,
    strictPort: true,
    hmr: testPort ? false : undefined,
    watch: { ignored: ['**/src-tauri/**', '**/.dev/**', '**/release/**'] },
  },
  build: { target: 'es2022', cssCodeSplit: true, reportCompressedSize: false },
  test: { include: ['tests/**/*.test.ts'], maxWorkers: 2 },
})
