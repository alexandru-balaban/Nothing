import {defineConfig} from 'vite';
// The site: the 3D Zürich viewer with calculator and business model at /, the pitch deck at /pitch
// (static, in public/), and /viewer/ (public/viewer) redirecting to / for old links.
export default defineConfig({
  appType: 'mpa',
  build: {
    target: 'es2022',
  },
});
