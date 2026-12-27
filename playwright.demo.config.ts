import { defineConfig } from '@playwright/test'
// The roadshow demo (docs/demo.md): a production build made in demo mode, with
// no database and no keys at all.
const APP = `http://127.0.0.1:${process.env.E2E_APP_PORT ?? '3027'}`
const env = {
  DEMO_MODE: 'true', NEXT_PUBLIC_APP_URL: APP, SESSION_SECRET: 'kq3Yv0bT7mXw2ZrN8sHcL5pJ1dGfU6eAoR9iKtVxQ4M=',
  DEMO_ADMIN_PASSWORD_HASH: '$2b$04$AVtS5G7PRaobOvYYJ5SPmu5DnbOb.iubr24y73C8BhYD.ON6LE4.W', // Fixture-demo-1
  TOURNAMENT_RELIABILITY_ENABLED: 'true', AUTOMATION_V2_ENABLED: 'true',
}
export default defineConfig({
  testDir: './tests/demo', fullyParallel: false, workers: 1, timeout: 60_000,
  use: { baseURL: APP, trace: 'retain-on-failure' },
  webServer: { command: `npm run build && npm start -- --hostname 127.0.0.1 --port ${new URL(APP).port}`, url: `${APP}/login`, timeout: 300_000, env },
})
