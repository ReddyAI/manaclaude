import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'jsdom',
    // The shops' times are turned into the person's own day.
    env: { TZ: 'America/Chicago' },
  },
});
