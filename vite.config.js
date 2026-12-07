import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  appType: 'spa',
  plugins: [react()],
  assetsInclude: ['**/*.lottie'],
  test: {
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/e2e/**', 'tests/*.spec.js'],
  },
});
