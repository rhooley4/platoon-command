// Builds dist/index.html: one self-contained page (the game ships as a single file so it runs anywhere, including
// as a claude.ai artifact). esbuild bundles src/client/main.js, which imports the simulation (src/sim, plain ES
// modules that also run in Node), into one IIFE inlined into src/template.html with the styles.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { build } from 'esbuild';

const src = new URL('./src/', import.meta.url);
const out = await build({
  entryPoints: [new URL('client/main.js', src).pathname], bundle: true, format: 'iife', write: false,
  target: 'es2020', charset: 'utf8', legalComments: 'none', logLevel: 'warning'
});
const js = out.outputFiles[0].text;
const css = readFileSync(new URL('styles.css', src), 'utf8');
const html = readFileSync(new URL('template.html', src), 'utf8')
  .replace('/* BUILD:STYLES */', () => css.trimEnd())
  .replace('/* BUILD:SCRIPT */', () => js.replace(/<\/script/gi, '<\\/script').trimEnd());

mkdirSync(new URL('./dist/', import.meta.url), { recursive: true });
writeFileSync(new URL('./dist/index.html', import.meta.url), html);
console.log(`dist/index.html: ${(html.length / 1024).toFixed(1)} KB`);
