import {defineConfig} from 'vite';
import {resolve} from 'node:path';
export default defineConfig({
  worker: {format: 'es'},
  build: {
    target: 'es2022',
    rollupOptions: {input: {main: resolve(__dirname, 'index.html'), viewer: resolve(__dirname, 'viewer/index.html')}},
  },
});
