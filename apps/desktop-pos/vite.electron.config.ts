import { defineConfig } from 'vite';
import * as path from 'node:path';

export default defineConfig({
  build: {
    outDir: 'dist-electron',
    emptyOutDir: true,
    target: 'node20',
    ssr: true,
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'electron/main.ts'),
        preload: path.resolve(__dirname, 'electron/preload.ts')
      },
      output: {
        entryFileNames: '[name].cjs',
        format: 'cjs'
      },
      external: [
        'electron',
        'node:sqlite',
        'node:crypto',
        'node:fs',
        'node:path',
        'node:net',
        'node:os',
        'node:http',
        'node:https',
        'node:child_process',
        'node:dgram'
      ]
    }
  },
  ssr: {
    noExternal: true
  }
});
