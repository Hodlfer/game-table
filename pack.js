// A .bgame pack is one file: "BGP1", a 4-byte little-endian header length,
// a JSON header, then every file back to back. See tools/build.mjs.
window.Pack = {
  async parse(blob) {
    const head = new DataView(await blob.slice(0, 8).arrayBuffer());
    if (blob.size < 8 || head.getUint32(0) !== 0x42475031) throw new Error('That file is not a game pack. Packs end in .bgame.');
    const n = head.getUint32(4, true);
    if (8 + n > blob.size) throw new Error('This pack is incomplete. Download it again.');
    const meta = JSON.parse(await blob.slice(8, 8 + n).text());
    const files = {};
    let at = 8 + n;
    for (const f of meta.files) {
      files[f.name] = blob.slice(at, at + f.size, f.type);
      at += f.size;
    }
    if (at !== blob.size) throw new Error('This pack is incomplete. Download it again.');
    return { meta, files, blob };
  },
};
