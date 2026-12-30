import { defineConfig } from 'vitest/config';
import solidPlugin from 'vite-plugin-solid';

export default defineConfig({
  plugins: [solidPlugin({ ssr: false }) as unknown as never],
  test: {
    globals: true,
    environment: 'jsdom',
    // play.test.ts runs real Vite servers; in worker THREADS their esbuild
    // keeps vitest from exiting. (forks is also vitest 2's default.)
    pool: 'forks',
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      reportsDirectory: './coverage',
      all: true,
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.test.{ts,tsx}',
        'src/**/*.d.ts',
        'src/**/*.viz.{ts,tsx}',
        'src/**/*.panel.tsx',
        'src/**/index.ts',
        'src/viz.ts', // re-export barrel
      ],
      // Publish guardrail: prepublishOnly runs `test:coverage`, so a publish
      // ABORTS if coverage regresses. lines/functions/statements are held at
      // 100; branches are floored at the current level (the remainder are
      // documented defensive guards — see the components' System null-checks).
      thresholds: {
        lines: 100,
        functions: 100,
        statements: 100,
        branches: 95,
      },
    },
  },
});
