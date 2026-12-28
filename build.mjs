// Monta a pasta www/ (o app em si) a partir de src/ e das bibliotecas.
import { build } from 'esbuild';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const woffToSfnt = require('./tools/woff2ttf.cjs');
const root = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const out = path.join(root, 'www');
const nm = (p) => path.join(root, 'node_modules', p);

fs.rmSync(out, { recursive: true, force: true });
for (const d of ['vendor/tess', 'fonts']) fs.mkdirSync(path.join(out, d), { recursive: true });

// HTML / CSS / ícone
for (const f of ['index.html', 'style.css', 'icon.png']) {
  const src = path.join(root, 'src', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(out, f));
}

// Leitor de PDF (pdf.js) - worker
fs.copyFileSync(nm('pdfjs-dist/build/pdf.worker.min.mjs'), path.join(out, 'vendor/pdf.worker.min.mjs'));
// Mapas de caracteres e fontes padrão do pdf.js (para PDFs com fontes não embutidas / asiáticas)
for (const d of ['cmaps', 'standard_fonts']) {
  fs.cpSync(nm('pdfjs-dist/' + d), path.join(out, 'vendor', d), { recursive: true });
}

// Reconhecimento de escrita (tesseract) - tudo local, funciona sem internet
fs.copyFileSync(nm('tesseract.js/dist/worker.min.js'), path.join(out, 'vendor/tess/worker.min.js'));
for (const f of fs.readdirSync(nm('tesseract.js-core'))) {
  if (/-lstm\.(wasm\.js|js|wasm)$/.test(f)) fs.copyFileSync(nm('tesseract.js-core/' + f), path.join(out, 'vendor/tess', f));
}
// sem .gz: o Android remove a extensão .gz dos arquivos do app
fs.writeFileSync(path.join(out, 'vendor/tess/por.traineddata'), zlib.gunzipSync(fs.readFileSync(nm('@tesseract.js-data/por/4.0.0_best_int/por.traineddata.gz'))));

// Fontes de "escrita bonita" convertidas para TTF (servem na tela e no PDF salvo)
const fonts = {
  caveat: 'caveat/files/caveat-latin-400-normal.woff',
  'caveat-bold': 'caveat/files/caveat-latin-700-normal.woff',
  dancing: 'dancing-script/files/dancing-script-latin-400-normal.woff',
  patrick: 'patrick-hand/files/patrick-hand-latin-400-normal.woff',
};
for (const [name, file] of Object.entries(fonts)) {
  fs.writeFileSync(path.join(out, 'fonts', name + '.ttf'), woffToSfnt(fs.readFileSync(nm('@fontsource/' + file))));
}

await build({
  entryPoints: [path.join(root, 'src/app.js')],
  bundle: true,
  format: 'esm',
  target: 'chrome120',
  outfile: path.join(out, 'app.js'),
  minify: true,
  sourcemap: false,
  logLevel: 'warning',
});
console.log('www/ pronto');
