import { build } from 'esbuild';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const actions = ['security-txt', 'pgp-key', 'verifiable-credential', 'did-configuration'];

await Promise.all(
  actions.map(async (name) => {
    const outdir = path.resolve(name, 'dist');
    await mkdir(outdir, { recursive: true });

    await build({
      entryPoints: [path.resolve('src', 'actions', `${name}.ts`)],
      outfile: path.join(outdir, 'index.cjs'),
      bundle: true,
      platform: 'node',
      target: 'node20',
      format: 'cjs',
      banner: {
        js: 'const __importMetaUrl = require("node:url").pathToFileURL(__filename).href;',
      },
      define: {
        'import.meta.url': '__importMetaUrl',
      },
      sourcemap: false,
      legalComments: 'none',
      logLevel: 'info',
    });
  }),
);
