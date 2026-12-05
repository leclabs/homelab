import { defineConfig } from 'tsup';

// One bin, one bundle. The baseline assets are read from `assets/` beside
// `dist/` at run time, so they ship in the package as files.
export default defineConfig({
  entry: { fleet: 'src/fleet.ts' },
  format: ['esm'],
  target: 'node22',
  clean: true,
  sourcemap: false,
  banner: { js: '#!/usr/bin/env node' },
});
