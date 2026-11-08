// Sbalí `dist/` do jednoho HTML souboru (inline JS + CSS) pro sdílení jako claude.ai artefakt.
// Použití: npm run build && node scripts/build-artifact.mjs <výstup.html>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2] ?? 'dist/heat-single.html';
const html = readFileSync('dist/index.html', 'utf8');
const css = [...html.matchAll(/<link rel="stylesheet"[^>]*href="\.\/([^"]+)"[^>]*>/g)].map((m) => readFileSync(join('dist', m[1]), 'utf8'));
const js = [...html.matchAll(/<script type="module"[^>]*src="\.\/([^"]+)"[^>]*><\/script>/g)].map((m) => readFileSync(join('dist', m[1]), 'utf8'));
const icon = 'data:image/svg+xml;base64,' + Buffer.from(readFileSync('public/icon.svg')).toString('base64');

// Artefakt si doplní <!doctype>, <head> i <body> sám – posíláme jen obsah.
const page = `<title>Heat závod</title>
<link rel="icon" href="${icon}">
<meta name="theme-color" content="#0f1216">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Saira+Condensed:wght@600;700;800&family=Saira:wght@400;500;600;700&display=swap">
<style>${css.join('\n')}</style>
<div id="app"></div>
<script type="module">${js.join('\n').replace(/<\/script/gi, '<\\/script')}</script>
`;
writeFileSync(out, page);
console.log(`${out}: ${(page.length / 1024).toFixed(1)} kB`);
