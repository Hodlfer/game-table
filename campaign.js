// What a campaign is, apart from any screen: plain records in, new records out. Nothing here changes its input.
//   c       the game's own campaign state, at shape number `schema`
//   played  games finished
//   line    one id per change, oldest first. A copy whose line holds this phone's last id carries on from it.
//   log     one entry per change. entry.snap names the campaign as it stood before that change.
window.Campaign = (() => {
  const MARK = 'BCAMP1\n';
  const id = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const head = (r) => r.line[r.line.length - 1];
  const point = ({ c, schema, title, over, played }) => ({ c, schema, title, over, played });
  // Every change goes through here, so the position before it can always be brought back.
  function step(r, next, entry) {
    const snap = id();
    return { ...r, ...next, line: [...r.line, id()], log: [...r.log, { at: Date.now(), ...entry, snap }], snaps: { ...r.snaps, [snap]: point(r) }, at: Date.now() };
  }
  const start = ({ game, gameTitle, name, options, pack, schema, c, title }) =>
    ({ id: id(), game, gameTitle, name, options, pack, schema, c, title, over: null, played: 0, table: [], line: [id()], log: [], snaps: {}, at: Date.now() });
  const finish = (r, { c, title, over, schema, pack, table, text }) =>
    step(r, { c, title, over, schema, pack, table, played: r.played + 1 }, { n: r.played + 1, players: table.map((p) => p.name), text });
  const update = (r, { c, title, schema, pack }) => step(r, { c, title, schema, pack }, { text: `Updated for version ${pack} of the game` });
  function rewind(r, snap) {
    const to = r.snaps[snap];
    if (!to) throw new Error('That moment is not in this campaign.');
    return step(r, to, { text: `Went back to ${after(to.played)}` });
  }
  const after = (n) => (n ? `the end of game ${n}` : 'the start');
  // A note changes nothing in the campaign, so it is neither a step in the line nor something to go back to.
  const note = (r, text) => ({ ...r, log: [...r.log, { at: Date.now(), text }] });

  // How a copy relates to the campaign already here: 'same', 'newer' and 'older' share one history, 'split' does not.
  const compare = (mine, copy) => (head(mine) === head(copy) ? 'same' : copy.line.includes(head(mine)) ? 'newer' : mine.line.includes(head(copy)) ? 'older' : 'split');

  // Copies come from other phones and from files, so their shape is checked before anything is kept.
  function check(r) {
    const text = (x, max) => typeof x === 'string' && x.length > 0 && x.length <= max;
    const count = (x) => Number.isInteger(x) && x >= 0;
    const obj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
    const spot = (p) => obj(p) && p.c !== undefined && p.c !== null && count(p.schema) && count(p.played) && typeof p.title === 'string' && (p.over === null || typeof p.over === 'string');
    const ok = obj(r) && text(r.id, 40) && text(r.game, 80) && text(r.gameTitle, 200) && text(r.name, 60) && spot(r) && Number.isFinite(r.at) && obj(r.options)
      && Array.isArray(r.table) && r.table.every((p) => obj(p) && text(p.name, 40))
      && Array.isArray(r.line) && r.line.length > 0 && r.line.every((x) => text(x, 40))
      && obj(r.snaps) && Object.values(r.snaps).every(spot)
      && Array.isArray(r.log) && r.log.every((e) => obj(e) && typeof e.text === 'string' && Number.isFinite(e.at) && (!e.players || (Array.isArray(e.players) && e.players.every((p) => typeof p === 'string'))));
    if (!ok) throw new Error('This campaign copy is damaged.');
    return r;
  }

  // The file is not readable text on purpose: a chat app that previews it must not give the story away.
  function encode(r) {
    const bytes = new TextEncoder().encode(JSON.stringify(r));
    let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return MARK + btoa(s);
  }
  const isCopy = (text) => text.startsWith(MARK.trim());
  function decode(text) {
    if (!isCopy(text)) throw new Error('That file is not a campaign copy.');
    let r;
    try { r = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(text.slice(MARK.length).trim()), (x) => x.charCodeAt(0)))); } catch { throw new Error('This campaign copy is incomplete. Send it again.'); }
    return check(r);
  }
  // Phones share only common file types, so the copy travels as .txt.
  const fileName = (r) => `${r.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'campaign'}-game-${r.played}.bcamp.txt`;

  return { start, finish, update, rewind, note, compare, check, encode, decode, isCopy, fileName, head, after };
})();
