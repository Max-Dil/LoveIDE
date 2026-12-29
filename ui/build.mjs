// Собрать интерфейс: node ui/build.mjs
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ui = path.dirname(fileURLToPath(import.meta.url)), out = path.join(ui, 'dist');
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out);
const o = { bundle: true, minify: true, outdir: out, loader: { '.ttf': 'file', '.woff2': 'file', '.svg': 'dataurl' }, logLevel: 'warning', target: 'chrome140' };
await build({ ...o, entryPoints: { app: path.join(ui, 'src/main.js') }, format: 'iife' });
await build({ ...o, entryPoints: { style: path.join(ui, 'style.css') } });
await build({ ...o, entryPoints: { 'editor.worker': 'monaco-editor/editor/editor.worker.js', 'json.worker': 'monaco-editor/language/json/json.worker.js' }, format: 'iife', absWorkingDir: path.join(ui, '..') });
fs.copyFileSync(path.join(ui, 'index.html'), path.join(out, 'index.html'));
fs.copyFileSync(path.join(ui, '../assets/logo.png'), path.join(out, 'logo.png'));
