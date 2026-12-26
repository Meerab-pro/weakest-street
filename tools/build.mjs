// Step 2: shrink the raw downloads into the small files in data/.   node tools/build.mjs
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { AREAS, loadBox } from "./areas.mjs";

const steps = (list) => {            // save each coordinate as the step from the one before
  const out = [];
  let a = 0, b = 0;
  for (const [lat, lon] of list) {
    const x = Math.round(lat * 1e6), y = Math.round(lon * 1e6);
    out.push(x - a, y - b);
    [a, b] = [x, y];
  }
  return out;
};
// Join lines that share an end, so a lake drawn in pieces becomes one ring.
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
function stitch(lines) {
  const left = lines.filter((l) => l.length > 1).map((l) => [...l]), done = [];
  while (left.length) {
    let line = left.pop();
    for (let i = 0; i < left.length && !same(line[0], line.at(-1)); i++) {
      const l = left[i];
      if (same(line.at(-1), l[0])) line = [...line, ...l.slice(1)];
      else if (same(l.at(-1), line[0])) line = [...l, ...line.slice(1)];
      else continue;
      left.splice(i, 1);
      i = -1;
    }
    done.push(line);
  }
  return done;
}

// In OpenStreetMap, land is always on the left of a coastline. So: cut the coast at the edge of our box,
// then walk anticlockwise round the edge from the end of one coast to the start of the next.
function landShapes(coast, [s, w, n, e]) {
  const inside = ([y, x]) => y >= s && y <= n && x >= w && x <= e;
  const rings = [], cuts = [];
  const edgeHit = (a, b) => {           // where the step from a (inside) to b (outside) meets the edge
    let t = 1;
    const dy = b[0] - a[0], dx = b[1] - a[1];
    if (b[0] < s) t = Math.min(t, (s - a[0]) / dy); if (b[0] > n) t = Math.min(t, (n - a[0]) / dy);
    if (b[1] < w) t = Math.min(t, (w - a[1]) / dx); if (b[1] > e) t = Math.min(t, (e - a[1]) / dx);
    return [a[0] + dy * t, a[1] + dx * t];
  };
  for (let line of coast) {
    if (line.every(inside)) { if (same(line[0], line.at(-1))) rings.push(line); continue; }
    if (same(line[0], line.at(-1))) {   // start a closed coast from a spot outside the box
      const k = line.findIndex((p) => !inside(p));
      line = [...line.slice(k, -1), ...line.slice(0, k + 1)];
    }
    let part = null;
    line.forEach((p, i) => {
      const before = line[i - 1];
      if (inside(p)) { if (!part) part = before ? [edgeHit(p, before), p] : [p]; else part.push(p); }
      else if (part) { part.push(edgeHit(before, p)); cuts.push(part); part = null; }
    });
  }
  const H = n - s, W = e - w, around = 2 * (H + W), near = 1e-9;
  const place = ([y, x]) => Math.abs(y - s) < near ? x - w : Math.abs(x - e) < near ? W + y - s
    : Math.abs(y - n) < near ? W + H + e - x : 2 * W + H + n - y;           // distance walked anticlockwise from the south-west
  const corners = [[W, [s, e]], [W + H, [n, e]], [2 * W + H, [n, w]], [around, [s, w]]];
  const left = new Set(cuts);
  while (left.size) {
    const [first] = left, ring = [];
    for (let now = first; now;) {
      left.delete(now);
      ring.push(...now);
      const from = place(now.at(-1)), gap = (c) => (place(c[0]) - from + around) % around;
      const next = [first, ...left].sort((a, b) => gap(a) - gap(b))[0], far = gap(next);
      corners.map(([d, c]) => [(d - from + around) % around, c]).filter(([d]) => d < far).sort((a, b) => a[0] - b[0]).forEach(([, c]) => ring.push(c));
      now = next === first ? null : next;
    }
    rings.push(ring);
  }
  return rings;
}

// Driveways and car park lanes are left out: they only matter to one address.
const SKIP_SERVICE = new Set(["driveway", "parking_aisle", "drive-through"]);

for (const area of AREAS) {
  const file = new URL(`./raw/${area.id}.json`, import.meta.url);
  if (!existsSync(file)) { console.log(`${area.id}: no raw file, skipped`); continue; }
  const raw = JSON.parse(readFileSync(file, "utf8"));
  const spots = new Map(), ways = [], buildings = [], water = [], rivers = [], coast = [], seen = new Set();
  for (const e of raw.elements) if (e.type === "node") spots.set(e.id, [e.lat, e.lon]);
  const nodes = [], index = new Map();
  const numberOf = (id) => { if (!index.has(id)) { index.set(id, nodes.length); nodes.push(spots.get(id)); } return index.get(id); };
  const box = loadBox(area), inBox = ([lat, lon]) => lat >= box[0] && lat <= box[2] && lon >= box[1] && lon <= box[3];

  for (const e of raw.elements) {
    const t = e.tags || {}, key = e.type + e.id;
    if (e.type === "node" || seen.has(key + !!t.highway)) continue;
    seen.add(key + !!t.highway);
    if (t.highway && e.nodes) {
      if (t.area === "yes" || SKIP_SERVICE.has(t.service)) continue;
      const kind = t.highway.replace("_link", "").replace("_", " ");
      ways.push([t.name || t.ref || "", kind, e.nodes.filter((n) => spots.has(n)).map(numberOf)]);
    } else if (t.building && e.center) {
      const c = [e.center.lat, e.center.lon];
      if (inBox(c)) buildings.push(c);
    } else {
      const lines = (e.geometry ? [e] : (e.members || []).filter((m) => m.geometry && m.role !== "inner"))
        .map((m) => m.geometry.filter(Boolean).map((p) => [p.lat, p.lon]));
      if (t.natural === "coastline") coast.push(...lines);
      else if (t.waterway) rivers.push(...lines);
      else water.push(...stitch(lines));
    }
  }
  buildings.sort((a, b) => a[0] - b[0]);
  const data = { id: area.id, name: area.name, country: area.country, show: area.show, load: box,
    mapDate: raw.osm3s.timestamp_osm_base.slice(0, 10), credit: "© OpenStreetMap contributors, ODbL 1.0",
    nodes: steps(nodes), ways, buildings: steps(buildings),
    water: water.map(steps), rivers: rivers.map(steps), land: landShapes(stitch(coast), box).map(steps) };
  const text = `// Map data © OpenStreetMap contributors, available under the Open Database Licence: openstreetmap.org/copyright\n` +
    `(globalThis.AREAS ||= {})[${JSON.stringify(area.id)}] = ${JSON.stringify(data)};\n`;
  writeFileSync(new URL(`../data/${area.id}.js`, import.meta.url), text);
  console.log(`${area.id}: ${ways.length} streets, ${buildings.length} buildings, ${data.land.length} land shapes, ${(text.length / 1e3).toFixed(0)} KB`);
}
