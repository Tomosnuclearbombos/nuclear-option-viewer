// Tacview recording (.acmi or .zip.acmi) from a Nuclear Option server -> a replay file for Kelly's Replay Mod
// (replay format 12). Runs in the browser: the file never leaves the player's computer.
// Written from the format as Kelly's Replay Mod 1.0.0 / 1.1 RC1 reads it (ReplayRecordingHeader, ReplayRecordTransport,
// the Spawn, Move, ControlInputs, ToggleGear, AircraftStatus, Ejection, ActorIdentity and Despawn events).
import { UNITS } from './units.js';
import { GAME } from './gamedata.js';

const FORMAT = 12;
const MAGIC = 12549;
const COMPLETED = 0x36525043;
const MAX_DURATION = 7 * 24 * 60 * 60;
// event type numbers (ReplayMod.Events.EventType)
const EV = { Spawn: 1, Despawn: 2, Move: 3, ControlInputs: 5, PartDetach: 6, ToggleGear: 7, PartDamage: 12, Ejection: 13, AircraftStatus: 15, MissileStatus: 16, MissileStores: 18, FuelTankStatus: 20, MissileDetonation: 21, UnitStatus: 23, PartMotion: 27, Countermeasure: 28, ActorIdentity: 29, FuelFlame: 32 };
const WRECK_SECONDS = 30;       // the game removes a downed plane 30 s after it is disabled
const SELF_REMOVING = ['AAM2', 'ARM1', 'ARH1'];   // their second motor's smoke trail removes itself in flight
const FLARE_TAIL = 15, MAX_FLARES = 500, MAX_FIRES = 250;   // the mod stops at 512 and 256 at once
// MapId in the recording -> the map key the game loads (MapKey.KeyType.GameWorldPrefab = 1)
const MAPS = { 'Terrain1': 'Heartland', 'Terrain_naval': 'Terrain_naval', 'Terrain_inland1': 'Inland' };
const LIVERY_TYPE = { builtin: 0, appdata: 1, workshop: 2 };   // LiveryKey.KeyType in the 0.35 game code

// ------------------------------------------------------------------ bytes, the way .NET BinaryWriter writes them
class Out {
  constructor(size = 1 << 16) { this.buf = new Uint8Array(size); this.dv = new DataView(this.buf.buffer); this.n = 0; }
  need(k) {
    if (this.n + k <= this.buf.length) return;
    let s = this.buf.length * 2; while (s < this.n + k) s *= 2;
    const b = new Uint8Array(s); b.set(this.buf.subarray(0, this.n)); this.buf = b; this.dv = new DataView(b.buffer);
  }
  u8(v) { this.need(1); this.buf[this.n++] = v & 255; }
  bool(v) { this.u8(v ? 1 : 0); }
  i16(v) { this.need(2); this.dv.setInt16(this.n, v, true); this.n += 2; }
  u16(v) { this.need(2); this.dv.setUint16(this.n, v, true); this.n += 2; }
  i32(v) { this.need(4); this.dv.setInt32(this.n, v, true); this.n += 4; }
  u32(v) { this.need(4); this.dv.setUint32(this.n, v >>> 0, true); this.n += 4; }
  i64(v) { this.need(8); this.dv.setBigInt64(this.n, BigInt(v), true); this.n += 8; }
  u64(v) { this.need(8); this.dv.setBigUint64(this.n, BigInt(v), true); this.n += 8; }
  f32(v) { this.need(4); this.dv.setFloat32(this.n, v, true); this.n += 4; }
  f64(v) { this.need(8); this.dv.setFloat64(this.n, v, true); this.n += 8; }
  bytes(b) { this.need(b.length); this.buf.set(b, this.n); this.n += b.length; }
  str(s) {   // BinaryWriter.Write(string): 7-bit length, then UTF-8
    const b = new TextEncoder().encode(s ?? ''); let len = b.length;
    do { let x = len & 127; len >>>= 7; if (len) x |= 128; this.u8(x); } while (len);
    this.bytes(b);
  }
  done() { return this.buf.slice(0, this.n); }
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let v = n; for (let k = 0; k < 8; k++) v = v & 1 ? 0xedb88320 ^ (v >>> 1) : v >>> 1; t[n] = v >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

// ------------------------------------------------------------------ reading the recording
// the text of a .acmi, or of the one file inside a .zip.acmi, as a stream: a recording can be close to 1 GB, so it is
// read from the file piece by piece and never held whole
async function recordingStream(file) {
  const view = async (from, to) => new DataView(await file.slice(from, to).arrayBuffer());
  const head = await view(0, 4);
  if (file.size < 4 || head.getUint8(0) !== 0x50 || head.getUint8(1) !== 0x4b) return file.stream();
  const base = Math.max(0, file.size - 66000), tail = await view(base, file.size);
  let e = tail.byteLength - 22; while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('This zip has no file list');
  const cd = tail.getUint32(e + 16, true), dir = await view(cd, cd + 46);
  if (dir.byteLength < 46 || dir.getUint32(0, true) !== 0x02014b50) throw new Error('This zip is damaged');
  const method = dir.getUint16(10, true), size = dir.getUint32(20, true), local = dir.getUint32(42, true);
  const lh = await view(local, local + 30), from = local + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
  const data = file.slice(from, from + size).stream();
  if (method === 0) return data;
  if (method === 8) return data.pipeThrough(new DecompressionStream('deflate-raw'));
  throw new Error('This zip uses a compression the converter can\'t open');
}

// every line of the recording, without holding the whole text
async function* recordingLines(file) {
  const reader = (await recordingStream(file)).pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const parts = (rest + value).split('\n'); rest = parts.pop();
    for (const l of parts) yield l.endsWith('\r') ? l.slice(0, -1) : l;
  }
  if (rest) yield rest;
}

// split a Tacview line on commas that are not escaped
function fields(s) {
  if (s.indexOf('\\') < 0) return s.split(',');
  const out = []; let cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length) { cur += s[++i]; continue; }
    if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur); return out;
}

// Unity rotation from the recorder's Tacview angles. The recorder writes roll = -z, pitch = -x, yaw = y of the unit's
// eulerAngles (degrees); Unity builds a rotation as Y, then X, then Z.
function quat(roll, pitch, yaw) {
  const d = Math.PI / 360, x = -pitch * d, y = yaw * d, z = -roll * d;
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  return [cy * sx * cz + sy * cx * sz, sy * cx * cz - cy * sx * sz, cy * cx * sz - sy * sx * cz, cy * cx * cz + sy * sx * sz];
}

// rotate a vector by a quaternion [x, y, z, w]
function turn(q, v) {
  const [x, y, z, w] = q, tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx];
}
const poseQuat = s => quat(s.roll, s.pitch, s.yaw);
const dist = (a, b) => Math.hypot(a.u - b.u, a.alt - b.alt, a.v - b.v);

function cleanName(s) {
  let t = (s || '').replace(/[<>\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
  t = Array.from(t).slice(0, 128).join('').trim();
  while (new TextEncoder().encode(t).length > 512) t = t.slice(0, -1);
  return t;
}

function parseLivery(s) {   // "(Builtin,0)" "(Workshop,123)" "(AppData,name)"
  const m = /^\((\w+),(.*)\)$/.exec(s || '');
  if (!m) return { type: 0, id: 0n, index: 0 };
  const type = LIVERY_TYPE[m[1].toLowerCase()] ?? 0;
  if (type === 2 && /^\d+$/.test(m[2])) return { type, id: BigInt(m[2]), index: 0 };
  if (type === 0 && /^-?\d+$/.test(m[2])) return { type, id: 0n, index: parseInt(m[2], 10) };
  return { type: 0, id: 0n, index: 0 };   // a paint job from someone's own folder can't travel: default paint
}

async function readGround(mapPath) {
  const { GROUND: g } = await import(`./ground-${mapPath}.js`), packed = Uint8Array.from(atob(g.data), c => c.charCodeAt(0));
  const raw = new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  const n = g.nx * g.nz, height = new Int16Array(n);   // low bytes, then high bytes, of the step from the point before
  for (let k = 0; k < n; k++) height[k] = (raw[k] | raw[n + k] << 8) + (k % g.nx ? height[k - 1] : k ? height[k - g.nx] : 0);
  return { ...g, height };
}

// ------------------------------------------------------------------ the conversion
// file: a File or Blob. Gives back the replay as a Blob.
export async function convert(file, report = () => {}) {
  let mapId = '', recorded = null, t = 0, title = '';
  const objs = new Map();      // tacview id (hex) -> state
  const PAGE = 1 << 24, pages = [new Out(PAGE + 65536)];   // every event body, in pages of 16 MB
  let times = new Float64Array(1 << 16), starts = new Uint32Array(1 << 16), sizes = new Uint32Array(1 << 16), pageOf = new Uint16Array(1 << 16), count = 0;
  let unknown = new Set(), withReplayData = false;
  const add = (time, type, write) => {
    if (count === times.length) {
      const twice = a => { const b = new a.constructor(a.length * 2); b.set(a); return b; };
      times = twice(times); starts = twice(starts); sizes = twice(sizes); pageOf = twice(pageOf);
    }
    let page = pages[pages.length - 1]; if (page.n >= PAGE) pages.push(page = new Out(PAGE + 65536));
    times[count] = time; starts[count] = page.n; pageOf[count] = pages.length - 1;
    page.u8(type); page.f64(time); write(page); sizes[count] = page.n - starts[count]; count++;
  };
  // a short piece cut from a line keeps the whole 64 KB it was read with in memory: store one copy of each text instead
  const texts = new Map(), copy = new TextDecoder(), bytesOf = new TextEncoder();
  const keep = v => { if (v.length < 13) return v; let x = texts.get(v); if (x === undefined) { if (texts.size > 20000) texts.clear(); x = copy.decode(bytesOf.encode(v)); texts.set(x, x); } return x; };
  let lineNo = 0;
  const flying = new Set();        // aircraft in the world now
  const missiles = [], flares = new Map(), flareList = [], blasts = [], downed = [], kills = new Map();
  const stats = { flares: 0, flaresSkipped: 0, missiles: 0, missilesFromPlanes: 0, blasts: 0, crashes: 0, falls: 0, realWrecks: 0, putAway: 0, guessed: 0, partsOff: 0 };
  const wrecked = new Set();       // planes with recorded break-ups (the //W lines of a recorder with RecordWrecks on)

  for await (let raw of recordingLines(file)) {
    if (++lineNo % 200000 === 0) report({ progress: lineNo });
    if (!raw) continue;
    if (raw[0] === '/') { if (raw.startsWith('//W ')) wreckLine(raw); continue; }
    if (raw[0] === '#') { t = parseFloat(raw.slice(1)) || t; continue; }
    if (raw[0] === '-') { const id = raw.slice(1), fl = flares.get(id); if (fl) { fl.end = t; flares.delete(id); } const o = objs.get(id); if (o && !o.gone) despawn(o, t); continue; }
    const f = fields(raw), id = f[0];
    if (id === '0') {
      for (const p of f.slice(1)) {
        const k = p.indexOf('='), key = p.slice(0, k), v = p.slice(k + 1);
        if (key === 'MapId') mapId = v.replace(/^NuclearOption\./, '');
        if (key === 'RecordingTime') recorded = Date.parse(v);
        if (key === 'Title') title = v;
        if (key === 'Event') onEvent(v);
      }
      continue;
    }
    if (!/^[0-9a-fA-F]+$/.test(id)) continue;
    if (id.length > 8) { effect(id, f); continue; }   // the recorder's own ids for flares, explosions and shells
    let o = objs.get(id);
    if (!o) objs.set(id, o = { id, unit: parseInt(id, 16) - 1, props: {}, samples: [], born: t, spawned: false, gone: false, inputs: {}, last: {} });
    for (const p of f.slice(1)) {
      const k = p.indexOf('='); if (k < 0) continue;
      const key = p.slice(0, k), v = p.slice(k + 1);
      if (key === 'T') pose(o, v, t);
      else if (key === 'Visible' && v === '0.0' || key === 'Visible' && v === '0') { if (!o.gone) despawn(o, t); }
      else o.props[key] = keep(v);
      if (key === 'AGL' && o.samples.length) { const s = o.samples[o.samples.length - 1]; o.floor = s.alt - parseFloat(v); }
      if (key === 'Loadout' || key === 'Brake') withReplayData = true;
    }
    if (!o.gone) changes(o, t);   // spawns it once it can, then writes what changed
  }

  function pose(o, v, time) {
    const p = v.split('|'), prev = o.samples.length ? o.samples[o.samples.length - 1] : null;
    const num = (s, d) => (s === undefined || s === '' ? d : parseFloat(s));
    // T = lon|lat|alt|roll|pitch|yaw|U|V|heading, empty = unchanged
    const s = {
      time,
      alt: num(p[2], prev?.alt ?? 0), roll: num(p[3], prev?.roll ?? 0), pitch: num(p[4], prev?.pitch ?? 0),
      yaw: num(p[5], prev?.yaw ?? 0), u: num(p[6], prev?.u ?? NaN), v: num(p[7], prev?.v ?? NaN)
    };
    if (!isFinite(s.u) || !isFinite(s.v)) return;
    if (!o.spawned) { o.samples.push(s); return; }   // kept until the spawn, which writes them
    o.before = prev; o.samples = [s];   // after it only the latest two are needed
    move(o, s, prev);
  }

  function velocity(s, prev) {
    if (!prev || s.time <= prev.time) return [0, 0, 0];
    const dt = s.time - prev.time;
    return [(s.u - prev.u) / dt, (s.alt - prev.alt) / dt, (s.v - prev.v) / dt];
  }

  function move(o, s, prev) {
    const q = s.q || quat(s.roll, s.pitch, s.yaw), vel = velocity(s, prev), unit = o.unit;
    add(s.time, EV.Move, w => {
      w.u32(unit); w.f64(s.time); w.f32(s.u); w.f32(s.alt); w.f32(s.v);
      w.f32(q[0]); w.f32(q[1]); w.f32(q[2]); w.f32(q[3]); w.f32(vel[0]); w.f32(vel[1]); w.f32(vel[2]);
    });
  }

  function trySpawn(o, time) {
    if (o.spawned || o.gone || !o.samples.length) return;
    const def = UNITS[o.props.Name];
    if (!def) { if (o.props.Name) unknown.add(o.props.Name); return; }
    const [jsonKey, kind] = def, s = o.samples[0];
    const aircraft = kind === 'aircraft';
    if (aircraft && o.props.Loadout === undefined && time - s.time < 1 && withReplayData) return;   // wait a moment for its weapons
    if (kind === 'missile' && o.samples.length < 2 && !o.ending) return;   // its start is worked out from its first two positions
    o.spawned = true; o.kind = kind; o.key = jsonKey;
    if (aircraft) flying.add(o);
    if (kind === 'missile') { launchPoint(o); missiles.push(o); }
    const first = o.samples[0]; if (first !== s) return trySpawnAt(o, first, def, time);
    trySpawnAt(o, s, def, time);
  }

  function trySpawnAt(o, s, def, time) {
    const [jsonKey, kind] = def, q = poseQuat(s), aircraft = kind === 'aircraft';
    o.spawnTime = s.time;
    const faction = o.props.Coalition && o.props.Coalition !== 'Neutral' ? o.props.Coalition : 'no faction'; o.side = faction;   // ReplaySpawnPolicy.NoFaction
    const weapons = aircraft ? (o.props.Loadout || '').split(';').filter((x, i, a) => a.length > 1 || x !== '') : [];
    const livery = parseLivery(o.props.Livery), unit = o.unit;
    add(s.time, EV.Spawn, w => {
      w.f64(s.time); w.u32(unit); w.str(jsonKey); w.str(faction);
      w.f32(s.u); w.f32(s.alt); w.f32(s.v); w.f32(q[0]); w.f32(q[1]); w.f32(q[2]); w.f32(q[3]);
      const v0 = kind === 'missile' ? velocity(o.samples[1] || s, s) : [0, 0, 0];
      w.f32(v0[0]); w.f32(v0[1]); w.f32(v0[2]);
      w.bool(aircraft);
      if (aircraft) {
        w.u8(livery.type); w.u64(livery.id); w.i32(livery.index);
        w.i32(weapons.length); for (const k of weapons) w.str(k || 'NULLPTR');
      }
      w.u32(o.props.Parent ? parseInt(o.props.Parent, 16) - 1 : unit);
    });
    const pilot = cleanName(o.props.Pilot || ''), call = cleanName(o.props.CallSign || '');
    if (aircraft && (pilot || call)) add(s.time, EV.ActorIdentity, w => {
      w.f64(s.time); w.u32(unit); w.u8(pilot ? 1 : 0);
      for (const x of [pilot, call]) { const b = new TextEncoder().encode(x); w.u16(b.length); w.bytes(b); }
    });
    for (let i = 1; i < o.samples.length; i++) move(o, o.samples[i], o.samples[i - 1]);
    changes(o, Math.min(Math.max(time, s.time), t));
  }

  function changes(o, time) {
    if (!o.spawned) return trySpawn(o, time);
    if (o.kind !== 'aircraft') return;
    const p = o.props, unit = o.unit;
    const vals = ['PitchControlInput', 'RollControlInput', 'YawControlInput', 'Throttle', 'Brake'].map(k => parseFloat(p[k] ?? '0') || 0);
    const key = vals.join('|');
    if (key !== o.last.inputs) {
      o.last.inputs = key;
      add(time, EV.ControlInputs, w => {
        w.f64(time); w.u32(unit); w.u8(63);
        for (const x of [...vals, 0]) w.i16(Math.trunc(Math.max(-1, Math.min(1, x)) * 10000));
      });
    }
    if (p.LandingGear !== undefined && p.LandingGear !== o.last.gear) {
      const down = p.LandingGear === '1'; o.last.gear = p.LandingGear;
      add(time, EV.ToggleGear, w => { w.f64(time); w.u32(unit); w.bool(down); });
    }
    if (p.Engine !== undefined && p.Engine !== o.last.engine) {
      const on = p.Engine === '1'; o.last.engine = p.Engine;
      add(time, EV.AircraftStatus, w => { w.f64(time); w.u32(unit); w.bool(on); w.u16(0); });
    }
  }

  function despawn(o, time) {
    if (!o.spawned) { o.ending = true; trySpawn(o, time); }
    o.gone = true; o.end = time; flying.delete(o);
    if (!o.spawned) return;
    if (o.kind === 'missile') {   // its explosion was written just before, under an id of its own
      for (let i = blasts.length - 1; i >= 0 && time - blasts[i].time < 0.15; i--) {
        const b = blasts[i];
        if (!b.used && b.name === o.props.Name && (!o.blast || dist(b, o.samples[o.samples.length - 1]) < dist(o.blast, o.samples[o.samples.length - 1]))) o.blast = b;
      }
      if (o.blast) o.blast.used = true;
      return;   // the rest is written at the end, when the ground heights are known
    }
    if (o.kind === 'aircraft') { downed.push(o); return; }   // settled at the end: its wreck lines come after this
    const unit = o.unit;
    add(time, EV.Despawn, w => { w.f64(time); w.u32(unit); w.bool(false); });
  }

  function onEvent(v) {
    const m = /^Message\|([0-9A-Fa-f]*)\|\[eject /.exec(v);
    if (m && m[1]) {
      const o = objs.get(m[1]);
      if (o && o.spawned && !o.gone) { const unit = o.unit, time = t; o.ejected = t; add(time, EV.Ejection, w => { w.f64(time); w.u32(unit); w.bool(false); }); }
    }
    const k = /^Destroyed\|([0-9A-Fa-f]+)\|\[kill /.exec(v);
    if (k && !kills.has(k[1])) kills.set(k[1], t);
  }

  // ---------------------------------------------------------------- ground heights
  let land = null;   // the game map's own heights, read in once the match has been read
  function groundAt(u, v, fallback) {
    if (!land) return Math.max(0, fallback ?? 0);
    const x = Math.max(0, Math.min(land.nx - 1.001, (u - land.x) / land.step)), z = Math.max(0, Math.min(land.nz - 1.001, (v - land.z) / land.step));
    const i = Math.floor(x), j = Math.floor(z), a = x - i, b = z - j, k = j * land.nx + i, h = land.height;
    return (h[k] * (1 - a) + h[k + 1] * a) * (1 - b) + (h[k + land.nx] * (1 - a) + h[k + land.nx + 1] * a) * b;
  }

  // ---------------------------------------------------------------- flares and explosions
  function effect(id, f) {
    let fl = flares.get(id), kind = '', name = '', armed = true, pos = null;
    for (const p of f.slice(1)) {
      const k = p.indexOf('='), key = p.slice(0, k), v = p.slice(k + 1);
      if (key === 'Type') kind = v; else if (key === 'Name') name = v; else if (key === 'Armed') armed = v !== '0'; else if (key === 'T') pos = v.split('|');
    }
    const num = (x, d) => (x === undefined || x === '' ? d : parseFloat(x)), at = pos && pos.length >= 9 ? [6, 7] : [3, 4];
    if (!fl && kind === 'Misc+Decoy+Flare') {
      fl = { time: t, points: [], end: null, near: [] };
      for (const o of flying) if (o.samples.length) { const s = o.samples[0], b = o.before; fl.near.push({ o, s, v: velocity(s, b), q: poseQuat(s) }); }
      flares.set(id, fl); flareList.push(fl);
    }
    if (fl && pos) {
      const l = fl.points[fl.points.length - 1], x = { time: t, u: num(pos[at[0]], l?.u ?? NaN), alt: num(pos[2], l?.alt ?? 0), v: num(pos[at[1]], l?.v ?? NaN) };
      if (isFinite(x.u) && isFinite(x.v)) fl.points.push(x);
    }
    if (kind === 'Misc+Explosion' && name && pos) {
      const x = { time: t, name, armed, u: num(pos[at[0]], NaN), alt: num(pos[2], 0), v: num(pos[at[1]], NaN) };
      if (!isFinite(x.u) || !isFinite(x.v)) return;
      blasts.push(x);
      if (armed) for (const o of flying) if (o.samples.length && dist(o.samples[0], x) < 60) o.hit = t;   // for when its fire starts
    }
  }

  // which plane dropped a flare: the one whose path over that second passes closest to the flare's first recorded point
  function writeFlare(fl, id) {
    const p1 = fl.points[0]; if (!p1) return false;
    let best = null, bestD = 80;
    for (const n of fl.near) {
      const dt = p1.time - n.s.time, along = [n.v[0] * dt, n.v[1] * dt, n.v[2] * dt], len = along[0] ** 2 + along[1] ** 2 + along[2] ** 2;
      const to = [p1.u - n.s.u, p1.alt - n.s.alt, p1.v - n.s.v], k = len ? Math.max(0, Math.min(1, (to[0] * along[0] + to[1] * along[1] + to[2] * along[2]) / len)) : 0;
      const d = Math.hypot(to[0] - k * along[0], to[1] - k * along[1], to[2] - k * along[2]);
      if (d < bestD) { bestD = d; best = n; }
    }
    if (!best) return false;
    const def = GAME.aircraft[best.o.key]?.flares[0]; if (!def) return false;
    const [slot, prefab, drag, speed, exits] = def;
    const turnNo = best.o.flareNo = (best.o.flareNo ?? -1) + 1, exit = exits[turnNo % Math.max(1, exits.length)] || [[0, 0, 0], [0, -1, 0]];
    const lag = fl.time - best.s.time, off = turn(best.q, exit[0]), dir = turn(best.q, exit[1]);
    let p = [best.s.u + best.v[0] * lag + off[0], best.s.alt + best.v[1] * lag + off[1], best.s.v + best.v[2] * lag + off[2]];
    let v = [best.v[0] + dir[0] * speed, best.v[1] + dir[1] * speed, best.v[2] + dir[2] * speed];
    const stop = Math.max(fl.end ?? t, p1.time), path = [{ time: fl.time, p, v }], step = 0.05;   // the game's own flare motion...
    for (let n = 1; fl.time + n * step < stop + step / 2; n++) {
      const sp = Math.hypot(...v); v = [v[0] - v[0] * sp * drag * step, v[1] - (v[1] * sp * drag + 9.81) * step, v[2] - v[2] * sp * drag * step];
      p = [p[0] + v[0] * step, p[1] + v[1] * step, p[2] + v[2] * step]; path.push({ time: fl.time + n * step, p, v });
    }
    // ...pulled onto the recorded points
    const pins = [{ time: fl.time, e: [0, 0, 0] }];
    // (at 30 points a second only some are used: over 0.03 s the rounding in the recording would read as speed)
    fl.points.forEach((x, i) => {
      if (i && i < fl.points.length - 1 && x.time - pins[pins.length - 1].time < 0.3) return;
      const n = Math.max(0, Math.min(path.length - 1, (x.time - fl.time) / step)), g = path[Math.floor(n)], h = path[Math.min(path.length - 1, Math.floor(n) + 1)], k = n - Math.floor(n);
      const e = [0, 1, 2].map(j => [x.u, x.alt, x.v][j] - g.p[j] - (h.p[j] - g.p[j]) * k), prev = pins[pins.length - 1];
      if (x.time - prev.time < 0.15) pins[pins.length - 1] = { time: i ? x.time : fl.time, e }; else pins.push({ time: x.time, e });
    });
    const life = stop - fl.time;
    for (let n = 0; n < path.length; n += 4) {
      const x = path[n], last = n + 4 >= path.length; let i = 0; while (i + 2 < pins.length && pins[i + 1].time < x.time) i++;
      const a = pins[i], b = pins[i + 1] || a, k = b.time > a.time ? Math.max(0, Math.min(1, (x.time - a.time) / (b.time - a.time))) : 0, dt = b.time - a.time;
      const at = [0, 1, 2].map(j => x.p[j] + a.e[j] + (b.e[j] - a.e[j]) * k), vel = [0, 1, 2].map(j => x.v[j] + (dt > 0 && k < 1 ? (b.e[j] - a.e[j]) / dt : 0));
      const sp = Math.hypot(...vel) || 1, q = quat(0, Math.asin(Math.max(-1, Math.min(1, vel[1] / sp))) * 180 / Math.PI, Math.atan2(vel[0], vel[2]) * 180 / Math.PI);
      const phase = n === 0 ? 0 : last ? 2 : 1, age = x.time - fl.time, key = best.o.key, unit = best.o.unit;
      add(x.time, EV.Countermeasure, w => {
        w.f64(x.time); w.u32(id); w.u8(phase);
        for (const c of [...at, ...q, ...vel]) w.f32(c);
        w.f32(age); w.f32(phase === 2 ? 0 : Math.max(0, life - age)); w.f32(phase === 2 ? age : -1); w.f32(FLARE_TAIL);
        if (phase === 0) { w.u32(unit); w.u8(0); w.u16(slot); text(w, key); text(w, prefab); w.u16(0); }
      });
    }
    return true;
  }
  function text(w, s) { const b = new TextEncoder().encode(s); w.u16(b.length); w.bytes(b); }

  // ---------------------------------------------------------------- missiles
  // where each weapon hangs on a plane, in the order the mod lists them
  function pylons(plane) {
    if (plane.stores !== undefined) return plane.stores;
    const def = GAME.aircraft[plane.key], load = (plane.props.Loadout || '').split(';'); plane.stores = null;
    if (!def || plane.props.Loadout === undefined) return null;
    const list = []; let n = 0;
    for (let i = 0; i < def.sets.length; i++) {
      const key = load[i]; if (!key || key === 'NULLPTR' || key === 'null') continue;
      const mount = GAME.mounts[key]; if (!mount) return null;   // a weapon this list does not have: leave the pylons alone
      for (const [rank, at] of def.sets[i]) for (const [missile, off] of mount) list.push({ rank, n: n++, missile, at: [at[0] + off[0], at[1] + off[1], at[2] + off[2]], fired: false });
    }
    plane.fireOrder = list.slice(); list.sort((a, b) => a.rank - b.rank || a.n - b.n);
    return plane.stores = list;
  }
  function writeStores(plane, time) {
    const list = plane.stores, unit = plane.unit, fired = list.map(x => x.fired); if (list.length > 256) return;
    add(time, EV.MissileStores, w => { w.f64(time); w.u32(unit); w.u16(fired.length); for (const x of fired) { w.i32(x ? 0 : 1); w.bool(x); w.bool(!x); } });
  }
  // the recorder writes a missile's first position 0.2 s after it left: put its start on the pylon it hung from
  function launchPoint(o) {
    const [a, b] = o.samples, parent = o.props.Parent ? objs.get(o.props.Parent) : null; stats.missiles++;
    if (o.born >= a.time - 0.001) return;
    let start = null; const gap = a.time - o.born, vel = b ? velocity(b, a) : [0, 0, 0];
    if (parent?.spawned && parent.kind === 'aircraft' && parent.samples.length) {
      const list = pylons(parent); let from = null;
      if (list) {
        from = parent.fireOrder.find(x => !x.fired && x.missile === o.key);
        if (!from && list.some(x => x.missile === o.key)) { for (const x of list) if (x.missile === o.key) x.fired = false; from = parent.fireOrder.find(x => x.missile === o.key); }   // rearmed since
        if (from) { from.fired = true; writeStores(parent, o.born); }
      }
      const s = parent.samples[0], pv = velocity(s, parent.before), lag = o.born - s.time, off = turn(poseQuat(s), from ? from.at : [0, -1, 0]);
      const p = { ...a, time: o.born, u: s.u + pv[0] * lag + off[0], alt: s.alt + pv[1] * lag + off[1], v: s.v + pv[2] * lag + off[2], roll: s.roll, pitch: s.pitch, yaw: s.yaw };
      const fast = /^(Shell_|Rocket)/.test(o.key) ? 1500 * gap : 0;   // these are at full speed at once
      if (dist(p, a) < 60 + fast + 2 * gap * Math.max(Math.hypot(...pv), Math.hypot(...vel))) { start = p; stats.missilesFromPlanes++; }
    }
    if (!start) start = { ...a, time: o.born, u: a.u - vel[0] * gap, alt: a.alt - vel[1] * gap, v: a.v - vel[2] * gap };
    o.samples.unshift(start);
  }
  function writeMissile(o) {
    const unit = o.unit, def = GAME.missiles[o.key], from = o.spawnTime, until = o.blast ? o.blast.time : o.end ?? Infinity;
    let late = false;
    if (def && def.m.length) {   // light its motors when the game would
      const m = def.m, lift = def.b.length && objs.get(o.props.Parent)?.kind !== 'aircraft' ? Math.max(...def.b.map(x => x[0] + x[1])) : 0;
      const status = (time, stage, booster) => { if (time < until) add(time, EV.MissileStatus, w => {
        w.f64(time); w.u32(unit); w.i32(stage); w.f32(time - from); w.f32(1); w.f32(0); w.bool(booster); w.u16(m.length);
        for (let i = 0; i < m.length; i++) { const lit = i < stage || i === stage && time >= at[i] - 1e-6; w.f32(i < stage ? 0 : Math.max(0.001, m[i][2])); w.f32(lit ? 0 : m[i][0]); w.bool(lit); }
      }); };
      const at = []; let clock = from + lift; for (const x of m) { at.push(clock + x[0]); clock += x[0] + x[1]; }
      if (SELF_REMOVING.includes(o.key) && until - at[1] > 8) late = true;
      if (lift) { status(from, 0, true); for (const b of def.b) status(from + b[0] + 0.01, 0, true); status(from + lift, 0, false); }
      else if (at[0] > from) status(from, 0, false);
      for (let i = 0; i < m.length; i++) { status(at[i], i, false); if (i + 1 === m.length || at[i + 1] > at[i] + m[i][1]) status(at[i] + m[i][1], i + 1, false); }
    }
    if (o.end === undefined) return;
    let gone = o.end; const b = o.blast;
    if (b) {
      const last = o.samples[o.samples.length - 1], time = Math.max(b.time, last.time), floor = groundAt(b.u, b.v, o.floor), low = b.alt - floor < 6;
      if (time > last.time) move(o, { ...last, time, u: b.u, alt: b.alt, v: b.v }, last);
      // This weapon's smoke trail removes itself some seconds after it is lit, and the mod then stops on its explosion.
      // So a missile that has flown for a while leaves quietly, and an unlit one takes its place for the explosion.
      let who = unit;
      if (late) {
        who = 0x70000000 + stats.blasts; const q = poseQuat(last), key = o.key, side = o.side, own = who;
        add(time, EV.Despawn, w => { w.f64(time); w.u32(unit); w.bool(false); });
        add(time, EV.Spawn, w => { w.f64(time); w.u32(own); w.str(key); w.str(side); w.f32(b.u); w.f32(b.alt); w.f32(b.v); for (const c of [...q, 0, 0, 0]) w.f32(c); w.bool(false); w.u32(own); });
      }
      add(time, EV.MissileDetonation, w => { w.f64(time); w.u32(who); w.f32(b.u); w.f32(b.alt); w.f32(b.v); w.f32(0); w.f32(1); w.f32(0); w.bool(b.armed); w.bool(false); w.bool(low); });
      gone = Math.max(gone, time) + 1; stats.blasts++;
      if (late) { add(gone, EV.Despawn, w => { w.f64(gone); w.u32(who); w.bool(false); }); return; }
    }
    add(gone, EV.Despawn, w => { w.f64(gone); w.u32(unit); w.bool(false); });
  }

  // ---------------------------------------------------------------- planes shot down or crashed
  // ESTIMATED: the recording stops following a plane when it counts as lost, often still in the air. From there it falls
  // with gravity and drag to the ground, burns, and is removed when the game would remove it.
  // standing on something the ground map does not have, such as a carrier: the plane's own recorded height says so
  const onDeck = (o, s) => o.floor !== undefined && s.alt - o.floor < 6 && dist(s, o.samples[o.samples.length - 1]) < 100;
  function writeLoss(o) {
    const s = o.samples[o.samples.length - 1], v0 = velocity(s, o.before), def = GAME.aircraft[o.key], unit = o.unit, lost = o.end;
    let time = Math.max(lost, s.time), p = [s.u, s.alt, s.v], v = v0.slice(), prev = s, roll = s.roll, pitch = s.pitch, yaw = s.yaw;
    const top = def?.heli ? 80 : 200, spin = (unit % 2 ? 1 : -1) * (def?.heli ? 20 : 50), step = 0.1;
    add(lost, EV.UnitStatus, w => { w.f64(lost); w.u32(unit); w.bool(true); w.u8(4); });
    add(lost, EV.AircraftStatus, w => { w.f64(lost); w.u32(unit); w.bool(false); w.u16(0); });
    const deck = onDeck(o, s), clear = deck ? 0 : p[1] - groundAt(p[0], p[2], o.floor);
    if (clear > 4) stats.falls++;
    for (let n = 0; !deck && n < 1200 && p[1] - groundAt(p[0], p[2], o.floor) > 1.5; n++) {
      const sp = Math.hypot(...v), k = 9.81 * sp / (top * top); v = [v[0] - v[0] * k * step, v[1] - (9.81 + v[1] * k) * step, v[2] - v[2] * k * step];
      p = [p[0] + v[0] * step, p[1] + v[1] * step, p[2] + v[2] * step]; time += step;
      const down = Math.atan2(v[1], Math.hypot(v[0], v[2])) * 180 / Math.PI; roll += spin * step;
      if (def?.heli) yaw += 90 * step; else pitch += (down - pitch) * 0.06;
      const floor = groundAt(p[0], p[2], o.floor); if (p[1] < floor) p[1] = floor;
      const x = { time, u: p[0], alt: p[1], v: p[2], roll: ((roll + 180) % 360 + 360) % 360 - 180, pitch, yaw: (yaw % 360 + 360) % 360 }; move(o, x, prev); prev = x;
    }
    const hit = time, x = { ...prev, time: hit + 0.05 }; move(o, x, { ...x, time: hit });
    const gone = hit + WRECK_SECONDS, tanks = def ? def.tanks.slice().sort((a, b) => b[3] - a[3]) : [];
    // burning from the blast that brought it down, or from the moment it was lost; more fires where it lands
    const lit = o.hit !== undefined && lost - o.hit < 10 ? o.hit : lost;
    if (clear > 4 && tanks[0]) flame(o, tanks[0], Math.max(lit, o.spawnTime), gone, s);
    const landed = clear > 4 ? tanks.slice(1, 5) : tanks.slice(0, 5);
    for (const k of landed) flame(o, k, hit, gone, x);
    for (const k of tanks.slice(0, 3)) add(hit, EV.FuelTankStatus, w => { w.f64(hit); w.u32(unit); w.u8(k[1]); w.bool(true); w.bool(true); w.bool(true); w.bool(false); });
    add(gone, EV.Despawn, w => { w.f64(gone); w.u32(unit); w.bool(false); });
    stats.crashes++;
    return gone;
  }
  // ---------------------------------------------------------------- planes whose break-up was recorded
  // //W lines (NOBlackBox RecordWrecks): h damage, d rotor blade hit, b part breaking off, f fuel, o origin, p positions of the plane (r) and
  // of every part that came off, e end. Nothing here is estimated.
  function wreckLine(raw) {
    const f = raw.split(' '), o = objs.get(f[2]); if (!o) return;
    const k = o.wreck ||= { hp: [], rotor: [], off: [], fuel: [], origin: [0, 0, 0], poses: [], path: [] }; wrecked.add(o);
    if (f[1] === 'o') k.origin = [+f[3], +f[4], +f[5]];
    else if (f[1] === 'b') k.off.push([t, +f[3]]);
    else if (f[1] === 'f') k.fuel.push([t, +f[3], f[4] === '1', f[5] === '1']);
    else if (f[1] === 'h') for (const x of f.slice(3)) { const [part, hp] = x.split(':'); k.hp.push([t, +part, +hp]); }
    else if (f[1] === 'd') k.rotor.push([t, +f[3], +f[4], +f[5], +f[6], +f[7]]);
    else if (f[1] === 'p') {
      const line = { time: t, parts: [] };
      for (const x of f.slice(3)) {
        const v = x.split(':'), q = [v[4] / 1000, v[5] / 1000, v[6] / 1000]; q.push(Math.sqrt(Math.max(0, 1 - q[0] ** 2 - q[1] ** 2 - q[2] ** 2)));
        const len = Math.hypot(...q); for (let i = 0; i < 4; i++) q[i] /= len;   // the recorder rounds, the game wants exactly 1
        const pose = { time: t, u: k.origin[0] + v[1] / 10, alt: k.origin[1] + v[2] / 10, v: k.origin[2] + v[3] / 10, q };
        if (v[0] === 'r') k.path.push(pose); else line.parts.push([+v[0], pose]);
      }
      if (line.parts.length) k.poses.push(line);
    }
  }
  function writeBreakup(o, until) {
    const k = o.wreck, unit = o.unit, hp = new Map(), off = new Set(); k.done = true; if (!o.spawned) return;
    // damage is written up to 0.2 s after it happened, a fire at once: a tank has to be torn open before it lights, or the
    // game's fireball does not come
    for (const [time, part] of k.fuel) for (const x of k.hp) if (x[1] === part && x[0] >= time && x[0] < time + 0.25) { x[0] = time; break; }
    k.hp.sort((a, b) => a[0] - b[0]);
    for (const [time, part, now] of k.hp) {
      const before = hp.get(part) ?? 100, lost = Math.max(0, before - now); hp.set(part, now); if (time > until || part < 0 || part > 255) continue;
      add(time, EV.PartDamage, w => { w.f64(time); w.u32(unit); w.u8(part); w.f32(now); w.f32(0); w.f32(lost); w.f32(0); w.f32(0); });
    }
    for (const [time, index, ...hit] of k.rotor) if (time <= until && index >= 0 && index < 256)
      add(time, EV.PartDamage, w => { w.f64(time); w.u32(unit); w.u8(index); w.f32(0); for (const x of hit) w.f32(x); });
    for (const [time, part] of k.off) if (time <= until && !off.has(part)) {
      off.add(part); stats.partsOff++;
      add(time, EV.PartDetach, w => { w.f64(time); w.u32(unit); w.u8(part); });
    }
    const def = GAME.aircraft[o.key], lit = new Set(), leaks = new Set(), burning = new Set();
    for (const [time, part, rupture, ignite] of k.fuel) if (time <= until) {   // the game reports each once; the replay wants what holds now
      if (rupture) leaks.add(part); if (ignite) burning.add(part);
      const ruptured = leaks.has(part), fire = burning.has(part);
      add(time, EV.FuelTankStatus, w => { w.f64(time); w.u32(unit); w.u8(part); w.bool(ruptured); w.bool(fire); w.bool(fire); w.bool(false); });
      const tank = fire && !lit.has(part) && def?.tanks.find(x => x[1] === part);
      if (tank) { lit.add(part); flame(o, tank, time, until, o.samples[o.samples.length - 1], trackOf(k, part)); }
    }
    const at = new Map(); let last = null;   // a part that lies still is not written again: it keeps its last place
    for (const line of k.poses) {
      if (line.time > until) break;
      for (const [part, pose] of line.parts) at.set(part, pose);
      const time = line.time, gap = last === null ? 0 : Math.min(0.5, time - last), parts = [...at.entries()].sort((a, b) => a[0] - b[0]); last = time;
      add(time, EV.PartMotion, w => {
        w.f64(time); w.u32(unit); w.f32(gap); w.u16(parts.length);
        for (const [part, x] of parts) { w.u8(part); w.u8(7); w.f32(x.u); w.f32(x.alt); w.f32(x.v); for (const c of x.q) w.f32(c); }
      });
    }
  }
  function writeWreck(o) {
    const path = o.wreck.path, unit = o.unit, lost = o.end; let prev = o.samples[o.samples.length - 1];
    // a player's plane stops being sent once they take their next one: its path freezes in the air, and from there it is estimated
    // a parked plane whose pilot got out is put away, not wrecked: the game takes it off the field after 2 s
    const parked = !kills.has(o.id) && dist(path[0], path[path.length - 1]) < 1;
    let stop = path.length - 1; while (stop > 1 && dist(path[stop], path[stop - 1]) < 0.15) stop--;
    const tip = path[stop], frozen = stop < path.length - 3 && !parked && !onDeck(o, tip) &&
      tip.alt - Math.max(...[[0, 0], [100, 0], [-100, 0], [0, 100], [0, -100]].map(([a, b]) => groundAt(tip.u + a, tip.v + b, o.floor))) > 25;
    for (const x of path.slice(0, stop + 2)) if (x.time > prev.time) { move(o, x, prev); o.before = prev; prev = x; }
    if (frozen) {
      stats.guessed++;
      const e = new Float64Array(3), [x, y, z, w] = tip.q;   // back to the recorder's angles for the estimate
      e[0] = Math.asin(Math.max(-1, Math.min(1, 2 * (w * x - y * z)))); e[1] = Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y)); e[2] = Math.atan2(2 * (w * z + x * y), 1 - 2 * (x * x + z * z));
      const d = 180 / Math.PI; o.before = path[stop - 1]; o.samples = [{ ...tip, q: undefined, pitch: -e[0] * d, yaw: e[1] * d, roll: -e[2] * d }]; o.end = tip.time; o.floor = undefined;
      const gone = writeLoss(o); writeBreakup(o, gone); return;
    }
    const gone = parked ? lost + 2 : Math.max(lost + WRECK_SECONDS, prev.time);
    add(lost, EV.UnitStatus, w => { w.f64(lost); w.u32(unit); w.bool(true); w.u8(4); });
    add(lost, EV.AircraftStatus, w => { w.f64(lost); w.u32(unit); w.bool(false); w.u16(0); });
    writeBreakup(o, gone); if (parked) stats.putAway++; else { stats.crashes++; stats.realWrecks++; }
    add(gone, EV.Despawn, w => { w.f64(gone); w.u32(unit); w.bool(false); });
  }
  let flameNo = 0;
  // where a part went: its own recorded path once it is off, else the plane's
  const trackOf = (k, part) => { const own = k.poses.flatMap(x => x.parts.filter(y => y[0] === part).map(y => y[1])); return own.length ? [...k.path.filter(x => x.time < own[0].time), ...own] : k.path; };
  // The game's fire on a tank: it hangs on the part, streams with its speed, and when the wreck is taken away it stays
  // behind on the ground and burns out by itself: flames for fire[3] seconds, smoke that thins out until fire[4].
  const burns = [];
  function flame(o, tank, from, until, s, track = []) {
    if (GAME.fires[tank[2]]) burns.push({ o, tank, from, until, s, track, over: from + GAME.fires[tank[2]][4] });
  }
  function writeFires(end) {
    burns.sort((a, b) => a.from - b.from); let live = [];
    for (const b of burns) {   // the mod holds 256 at once: past that the oldest one goes out early
      live = live.filter(x => x.over > b.from);
      if (live.length >= MAX_FIRES) live.shift().over = b.from;
      live.push(b);
    }
    for (const b of burns) writeFire(b, end);
  }
  function writeFire({ o, tank, from, until, s, track, over }, end) {
    const [n, light, lightLife, burn, smoke] = GAME.fires[tank[2]], id = ++flameNo, unit = o.unit, birth = o.spawnTime, key = o.key, still = [0, 0, 0, 1], all = 2 ** n - 1;
    const write = (time, body) => { if (time <= over && time <= end + WRECK_SECONDS) add(time, EV.FuelFlame, body); };
    const state = (time, phase, attached, at, speed, { mask = all, fade = 1, blend = 0, more } = {}) => write(time, w => {
      const age = time - from;
      w.f64(time); w.u32(id); w.u8(phase); w.bool(attached); w.f32(at.u); w.f32(at.alt); w.f32(at.v); for (const c of [...still, 0, 0, 0, ...still]) w.f32(c);
      w.f32(age); w.f32(speed); w.f32(age < lightLife && attached ? light : 0); w.f32(blend); w.u32(mask); w.u8(n); for (let i = 0; i < n; i++) w.f32(i && fade < 1 ? fade : 1);
      more?.(w);
    });
    const path = track.filter(x => x.time >= from && x.time <= until), speedAt = i => i > 0 && i < path.length ? Math.min(1000, Math.hypot(...velocity(path[i], path[i - 1]))) : 0;
    let last = path[0] || s, was = speedAt(1) || Math.min(1000, Math.hypot(...velocity(o.samples[o.samples.length - 1], o.before))), told = from;
    state(from, 0, true, last, was, { more: w => { w.u32(unit); w.u8(tank[1]); w.u16(tank[0]); w.f64(birth); text(w, key); text(w, tank[2]); } });
    for (let i = 1; i < path.length; i++) {
      const now = speedAt(i); last = path[i];
      if (last.time - told >= 0.5 && Math.abs(now - was) > 3) { state(last.time, 1, true, last, now); was = now; told = last.time; }
    }
    if (path.length && was > 1 && until > last.time + 0.1) state(last.time + 0.1, 1, true, last, 0);
    const stays = last.alt > 1.5 && over > until;   // a fire in the sea goes out, on land it burns on after the wreck
    if (stays) state(until - 0.05, 1, false, last, 0);
    const flamesOut = from + burn;
    if (n === 2 && flamesOut < (stays ? over : Math.min(over, until)) - 0.1) {
      state(flamesOut, 1, flamesOut < until - 0.05, last, 0, { mask: all & ~1 });
      if (stays && over > from + smoke - 0.1) state(over - 0.05, 1, false, last, 0, { mask: all & ~1, fade: 0, blend: smoke - burn - 0.05 });
    }
    const out = stays ? over : Math.min(over, until); write(out, w => { w.f64(out); w.u32(id); w.u8(2); });
  }

  const end = t;
  for (const o of objs.values()) if (!o.spawned && !o.gone) { o.ending = true; trySpawn(o, end + 10); }   // no weapons line came: spawn as it is
  if (MAPS[mapId]) land = await readGround(MAPS[mapId]);
  let open = [];
  flareList.forEach((fl, i) => {
    open = open.filter(x => x > fl.time);
    if (open.length < MAX_FLARES && writeFlare(fl, i + 1)) { open.push((fl.end ?? t) + FLARE_TAIL + 1); stats.flares++; } else stats.flaresSkipped++;
  });
  for (const o of missiles) writeMissile(o);
  downed.sort((a, b) => a.end - b.end); for (const o of downed) {
    const kill = kills.get(o.id);
    if (o.wreck?.path.length > 2) writeWreck(o);
    else if (kill !== undefined && o.end - kill < 1) { stats.guessed++; const gone = writeLoss(o); if (o.wreck) writeBreakup(o, gone); }
    else { const unit = o.unit, time = o.end; if (o.wreck) writeBreakup(o, time); add(time, EV.Despawn, w => { w.f64(time); w.u32(unit); w.bool(false); }); }
  }
  for (const o of wrecked) if (!o.wreck.done) writeBreakup(o, o.end ?? end);
  writeFires(end);
  let last = end; for (let i = 0; i < count; i++) if (times[i] > last) last = times[i];
  const duration = Math.min(MAX_DURATION, last);
  const order = new Uint32Array(count); for (let i = 0; i < count; i++) order[i] = i;
  order.sort((a, b) => times[a] - times[b] || a - b);

  // header (ReplayRecordingHeader.Write) with the completion marker set
  const mapPath = MAPS[mapId];
  if (!mapPath) throw new Error(`This recording's map (${mapId || 'none'}) is not one the converter knows`);
  const ticks = BigInt(Math.round(((recorded || Date.now()) + 62135596800000) * 10000));
  const meta = JSON.stringify({ schema: 1, capture: 'converted_from_tacview', converter: 'PTA ACMI to KRM 2', estimated: 'where a lost plane falls after the recording stops following it, its fire and wreck; motor burn times', source_title: title.slice(0, 200) });
  const h = new Out();
  h.i32(MAGIC); h.u8(FORMAT); h.u8(0); h.u8(0); h.u8(1); h.str(mapPath); h.i64(ticks);
  h.i32(COMPLETED); h.f64(duration); h.i64(count); h.u16(0);
  const mb = new TextEncoder().encode(meta); h.i32(mb.length); h.u32(crc32(mb)); h.bytes(mb);
  const c = new Out(); c.u8(FORMAT); c.u8(1); c.str(mapPath); c.i64(ticks); c.u16(0); c.str(meta);
  h.u32(crc32(c.done()));

  const parts = []; let out = new Out(PAGE + 65536); out.bytes(h.done());
  for (let k = 0; k < count; k++) {
    const i = order[k], body = pages[pageOf[i]].buf.subarray(starts[i], starts[i] + sizes[i]);
    out.i32(body.length); out.u32(crc32(body)); out.bytes(body);
    if (out.n >= PAGE) { parts.push(new Blob([out.buf.subarray(0, out.n)])); out.n = 0; if (parts.length % 8 === 0) await new Promise(r => setTimeout(r)); }
  }
  parts.push(new Blob([out.buf.subarray(0, out.n)]));
  report({ events: count, units: [...objs.values()].filter(o => o.spawned).length, unknown: [...unknown], duration, map: mapPath, withReplayData, ...stats });
  return new Blob(parts, { type: 'application/octet-stream' });
}
