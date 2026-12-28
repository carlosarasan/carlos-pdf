// Converte WOFF (v1) para TTF/OTF, para embutir as fontes no PDF.
const zlib = require('zlib');
module.exports = function woffToSfnt(buf) {
  if (buf.toString('ascii', 0, 4) !== 'wOFF') throw new Error('not woff');
  const flavor = buf.readUInt32BE(4), n = buf.readUInt16BE(12);
  const tables = [];
  for (let i = 0; i < n; i++) {
    const o = 44 + i * 20;
    const tag = buf.readUInt32BE(o), off = buf.readUInt32BE(o + 4), comp = buf.readUInt32BE(o + 8),
      orig = buf.readUInt32BE(o + 12), sum = buf.readUInt32BE(o + 16);
    let data = buf.subarray(off, off + comp);
    if (comp < orig) data = zlib.inflateSync(data);
    tables.push({ tag, sum, data });
  }
  let es = 0; while ((1 << (es + 1)) <= n) es++;
  const sr = (1 << es) * 16;
  const head = Buffer.alloc(12 + 16 * n);
  head.writeUInt32BE(flavor, 0); head.writeUInt16BE(n, 4); head.writeUInt16BE(sr, 6);
  head.writeUInt16BE(es, 8); head.writeUInt16BE(n * 16 - sr, 10);
  let pos = head.length; const parts = [head];
  tables.forEach((t, i) => {
    const o = 12 + i * 16;
    head.writeUInt32BE(t.tag, o); head.writeUInt32BE(t.sum, o + 4);
    head.writeUInt32BE(pos, o + 8); head.writeUInt32BE(t.data.length, o + 12);
    const pad = (4 - (t.data.length % 4)) % 4;
    parts.push(t.data, Buffer.alloc(pad)); pos += t.data.length + pad;
  });
  return Buffer.concat(parts);
};
