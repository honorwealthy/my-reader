import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// 支援子路徑部署（例如 GitHub Pages 的 /reader/）與根目錄部署
// 透過環境變數 VITE_BASE 可覆寫基礎路徑，預設為 './'
const rawBase = process.env.VITE_BASE || './';
const base = rawBase === '//' ? '/' : rawBase.replace(/\/{2,}/g, '/');

export default defineConfig({
  base,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png'],
      manifest: {
        name: '墨流閱讀器',
        short_name: '墨流閱讀',
        description: '專為繁體中文長篇文字設計的離線左右翻頁閱讀器',
        lang: 'zh-Hant',
        theme_color: '#1D1E21',
        background_color: '#1D1E21',
        display: 'standalone',
        orientation: 'portrait',
        start_url: base,
        scope: base,
        icons: [
          {
            src: 'icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: 'icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        // 離線快取所有應用程式靜態資產
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        // 額外快取可選的雲端中文字型，離線也能保持一致字體
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'google-fonts-stylesheets',
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-webfonts',
              expiration: {
                maxEntries: 30,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
            },
          },
        ],
      },
    }),
  ],
});
