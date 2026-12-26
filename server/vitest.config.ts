import { defineConfig } from 'vitest/config';

/** Some tests ask thousands of questions or play 60 matches: seconds here, and twice that on a busy GitHub machine. */
export default defineConfig({ test: { testTimeout: 30_000 } });
