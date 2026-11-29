import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['tests/**/*.test.ts', 'web/tests/unit/**/*.test.js'], testTimeout: 30000, hookTimeout: 30000, pool: 'forks', fileParallelism: false, setupFiles: ['tests/helpers/no-network.ts'] } });
