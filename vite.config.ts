import { defineConfig } from 'vite'
import path from 'node:path'
import electron from 'vite-plugin-electron/simple'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { getChannel } = require('./scripts/release-settings.cjs')
const buildIdentity = getChannel(process.env.TERMINUS_RELEASE_CHANNEL || 'stable')
const buildDefine = { __TERMINUS_BUILD__: JSON.stringify(buildIdentity) }
const useElectron = process.env.VITE_ELECTRON === '1'

// https://vitejs.dev/config/
export default defineConfig({
  define: buildDefine,
  server: {
    port: 5173,
    strictPort: true,
  },
  plugins: [
    {
      name: 'terminus-release-branding',
      transformIndexHtml: (html) => html.replace('/prod-icon.png', `/${buildIdentity.iconFile}`).replace('<title>Terminus</title>', `<title>${buildIdentity.productName}</title>`),
      generateBundle() { this.emitFile({ type: 'asset', fileName: 'release-identity.json', source: JSON.stringify(buildIdentity, null, 2) }) }
    },
    react(),
    tailwindcss(),
    ...(useElectron
      ? [
          electron({
            main: {
              entry: 'electron/main.ts',
              vite: { define: buildDefine },
            },
            preload: {
              input: path.join(__dirname, 'electron/preload.ts'),
            },
            renderer: process.env.NODE_ENV === 'test' ? undefined : {},
          }),
        ]
      : []),
  ],
})
