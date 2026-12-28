// Ponte com o Android (salvar, compartilhar, abrir com, botão voltar)
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { App } from '@capacitor/app';

export const native = Capacitor.isNativePlatform();

function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(b64) {
  const bin = atob(b64); const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

// Salva em Documentos/CarlosPDF (ou na pasta do app, se o Android não deixar)
export async function savePdf(name, bytes) {
  const path = 'CarlosPDF/' + name;
  const data = toB64(bytes);
  try {
    try { await Filesystem.requestPermissions(); } catch {}
    await Filesystem.writeFile({ path, data, directory: Directory.Documents, recursive: true });
    const { uri } = await Filesystem.getUri({ path, directory: Directory.Documents });
    return { where: 'Documentos/CarlosPDF/' + name, uri };
  } catch (e) {
    console.warn('Documentos indisponível, salvando na pasta do app', e);
    await Filesystem.writeFile({ path, data, directory: Directory.External, recursive: true });
    const { uri } = await Filesystem.getUri({ path, directory: Directory.External });
    return { where: 'Android/data/…/CarlosPDF/' + name, uri };
  }
}

export async function sharePdf(uri, name) {
  await Share.share({ title: name, dialogTitle: 'Enviar PDF', files: [uri] });
}

export async function readUri(uri) {
  const r = await Filesystem.readFile({ path: uri });
  return typeof r.data === 'string' ? fromB64(r.data) : new Uint8Array(await r.data.arrayBuffer());
}

export function nameFromUri(uri) {
  try {
    const last = decodeURIComponent(uri.split('?')[0].split('/').pop() || '');
    const clean = last.split(':').pop();
    return /\.pdf$/i.test(clean) ? clean : 'documento.pdf';
  } catch { return 'documento.pdf'; }
}

// PDF aberto a partir de outro app ("Abrir com Carlos PDF")
export function onOpenFile(cb) {
  if (!native) return;
  App.addListener('appUrlOpen', (e) => e?.url && cb(e.url));
  App.getLaunchUrl().then((r) => r?.url && cb(r.url)).catch(() => {});
}

export function onBack(cb) {
  if (!native) return;
  App.addListener('backButton', () => cb(() => App.exitApp()));
}
