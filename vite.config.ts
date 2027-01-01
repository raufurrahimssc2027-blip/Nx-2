import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), '');
  const resolvedNativeBackendUrl =
    [env.VITE_APP_URL, env.VITE_API_URL, env.APP_URL]
      .map((v) => (v || '').trim().replace(/\/+$/, ''))
      .find(
        (v) =>
          Boolean(v) &&
          v !== 'MY_APP_URL' &&
          /^https?:\/\//i.test(v) &&
          !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(v)
      ) || 'https://ais-pre-d3c7vooggffztpxrtvgsdf-549050827655.us-west1.run.app';

  return {
    plugins: [react(), tailwindcss()],
    define: {
      'import.meta.env.VITE_BUILD_BACKEND_URL': JSON.stringify(resolvedNativeBackendUrl),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
      dedupe: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'react-is',
        'scheduler',
      ],
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'react-is',
        'scheduler',
        'lucide-react',
        'recharts',
        'motion',
        'firebase/app',
        'firebase/auth',
        'firebase/firestore',
        'firebase/storage',
        '@capacitor/app',
        '@capacitor/core',
        'hls.js',
        'katex',
      ],
    },
    build: {
      chunkSizeWarningLimit: 1200,
      reportCompressedSize: false,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/scheduler/') || id.includes('node_modules/react-is/')) {
              return 'vendor-react';
            }
            if (id.includes('node_modules/firebase/') || id.includes('node_modules/@firebase/')) {
              return 'vendor-firebase';
            }
            if (id.includes('node_modules/recharts/') || id.includes('node_modules/d3-') || id.includes('node_modules/victory-vendor/')) {
              return 'vendor-charts';
            }
            if (id.includes('node_modules/katex/')) {
              return 'vendor-math';
            }
            if (id.includes('node_modules/hls.js/')) {
              return 'vendor-media';
            }
            if (id.includes('node_modules/pdfjs-dist/')) {
              return 'vendor-pdf';
            }
            if (id.includes('node_modules/@capacitor/') || id.includes('node_modules/@codetrix-studio/')) {
              return 'vendor-capacitor';
            }
            if (id.includes('node_modules/lucide-react/')) {
              return 'vendor-icons';
            }
            if (id.includes('node_modules/motion/') || id.includes('node_modules/framer-motion/')) {
              return 'vendor-motion';
            }
            return undefined;
          },
        },
      },
    },
    server: {
      port: 3000,
      host: '0.0.0.0',
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify - file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
