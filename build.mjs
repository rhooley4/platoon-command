// Builds dist/index.html: one self-contained page (the game ships as a single file so it
// runs anywhere, including as a claude.ai artifact). src/*.js files are concatenated in
// filename order into ONE shared block scope, so later files can use earlier files' names.
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';

const src = new URL('./src/', import.meta.url);
const files = readdirSync(src).filter(f => /^\d\d-.*\.js$/.test(f)).sort();
const js = files.map(f => `// ===== ${f} =====\n${readFileSync(new URL(f, src), 'utf8')}`).join('\n');
const css = readFileSync(new URL('styles.css', src), 'utf8');
const html = readFileSync(new URL('template.html', src), 'utf8')
  .replace('/* BUILD:STYLES */', () => css.trimEnd())
  .replace('/* BUILD:SCRIPT */', () => `{\n${js}}\n`);

mkdirSync(new URL('./dist/', import.meta.url), { recursive: true });
writeFileSync(new URL('./dist/index.html', import.meta.url), html);
console.log(`dist/index.html: ${files.length} modules, ${(html.length / 1024).toFixed(1)} KB`);
