// ビルド：src/ を esbuild で 1 本の app.js にまとめ、
//   dist/index.html + dist/app.js（claude.ai アーティファクト用）
//   dist/kanade-daw.html（1 ファイルで動く単体版）
//   dist/THIRD_PARTY_LICENSES.txt
// を作る。使い方: node build.mjs
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(root, 'dist');
fs.mkdirSync(out, { recursive: true });

// 同梱するオープンソースのライセンス
const PKGS = ['tone', '@tonejs/midi', 'midi-file', 'array-flatten', 'standardized-audio-context', 'automation-events', 'tslib', '@babel/runtime'];
const licenses = PKGS.map((name) => {
  const dir = path.join(root, 'node_modules', name);
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const file = fs.readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
  return { name: `${name} ${pkg.version}（${pkg.license}）`, text: file ? fs.readFileSync(path.join(dir, file), 'utf8').trim() : pkg.license };
});

const result = await esbuild.build({
  entryPoints: [path.join(root, 'src/main.js')],
  bundle: true,
  format: 'esm',
  target: ['es2020', 'chrome90', 'safari15', 'firefox90'],
  minify: true,
  write: false,
  legalComments: 'none',
  define: { __LICENSES__: JSON.stringify(licenses) },
  banner: { js: '/*! KANADE DAW. Built on Tone.js (MIT) and @tonejs/midi (MIT) with their dependencies (MIT / 0BSD). License texts: THIRD_PARTY_LICENSES.txt and the in-app "このソフトについて" dialog. */' },
  logLevel: 'warning',
});
const js = result.outputFiles[0].text;
const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
const tpl = fs.readFileSync(path.join(root, 'src/index.html'), 'utf8');
const style = `<style>\n${css}</style>`;

// 置換文字列の $ を特別扱いさせないため関数で渡す
const page = tpl.replace('<!--STYLE-->', () => style).replace('<!--SCRIPT-->', () => '<script type="module" src="app.js"></script>');
const single = tpl.replace('<!--STYLE-->', () => style).replace('<!--SCRIPT-->', () => `<script type="module">\n${js.replace(/<\/(script)/gi, '<\\/$1')}\n</script>`);

fs.writeFileSync(path.join(out, 'index.html'), page);
fs.writeFileSync(path.join(out, 'app.js'), js);
fs.writeFileSync(path.join(out, 'kanade-daw.html'), single);
fs.writeFileSync(path.join(out, 'THIRD_PARTY_LICENSES.txt'), licenses.map((l) => `==== ${l.name} ====\n\n${l.text}\n`).join('\n'));
const kb = (s) => (Buffer.byteLength(s) / 1024).toFixed(0) + ' KB';
console.log(`dist/index.html ${kb(page)}, dist/app.js ${kb(js)}, dist/kanade-daw.html ${kb(single)}`);
