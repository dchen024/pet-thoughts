import { defineConfig } from 'vite';
export default defineConfig({
  server: { port: 5190, strictPort: true, host: true },
  preview: { port: 5190, host: true },
});
