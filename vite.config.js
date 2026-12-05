import {defineConfig} from 'vite';
import {resolve} from 'node:path';
// The site: the 3D Zürich viewer with calculator and business model at /, the pitch deck at /pitch
// (static, in public/), and /viewer/ (public/viewer) redirecting to / for old links.
export default defineConfig({
  build: {
    target: 'es2022',
    rollupOptions: {input: {
      main: resolve(__dirname, 'index.html'),
      flaat: resolve(__dirname, 'flaat/index.html'),
    }},
  },
});
