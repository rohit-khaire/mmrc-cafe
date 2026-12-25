import { build } from 'esbuild';

// Bundles the server and the shared rules. Packages stay in node_modules.
await build({
  entryPoints: ['src/main.ts', 'src/check.ts'], outdir: 'dist', bundle: true, platform: 'node', format: 'esm', target: 'node24', sourcemap: true,
  packages: 'external', alias: { '@mmrc/shared': '../shared/src/index.ts' },
});
