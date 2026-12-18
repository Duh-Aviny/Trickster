import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'protocol',
          root: './packages/protocol',
          include: ['src/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'signaling',
          root: './apps/signaling',
          include: ['src/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'desktop-main',
          root: './apps/desktop',
          include: ['src/main/**/*.test.ts', 'src/preload/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'desktop-renderer',
          root: './apps/desktop',
          include: ['src/renderer/**/*.test.tsx', 'src/renderer/**/*.test.ts'],
          environment: 'jsdom',
        },
      },
      {
        test: {
          name: 'lab-main',
          root: './apps/lab',
          include: ['src/main/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'lab-renderer',
          root: './apps/lab',
          include: ['src/renderer/**/*.test.ts'],
          environment: 'node',
        },
      },
    ],
  },
});
