/*
  Run with:  node --test tests/
  The big idea: the clever algorithm (Tarjan) must give the same answer as the slow, obvious way,
  which is to close every road one by one and see what can no longer be reached.
*/
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const S = require("../streets.js");
const ROOT = path.join(__dirname, "..");

for (const f of fs.readdirSync(path.join(ROOT, "data"))) require(path.join(ROOT, "data", f));

// ---------- The slow, obvious way. It shares no code with streets.js on purpose. ----------
function slowReach(map, closed) {
  const seen = map.points.map((_, i) => i === 0);
  for (let changed = true; changed;) {
    changed = false;
    map.roads.forEach((r, id) => {
      if (id !== closed && seen[r.from] !== seen[r.to]) { seen[r.from] = seen[r.to] = true; changed = true; }
    });
  }
  return seen;
}

function slowAnswer(map) {
  const open = slowReach(map, -1), cutters = new Map(), oneWay = new Set();
  map.roads.forEach((road, id) => {
    if (!open[road.from]) return;
    const after = slowReach(map, id);
    const lost = open.map((o, p) => o && !after[p]);
    const points = lost.filter(Boolean).length;
    if (!points) return;
    let places = 0;
    map.roads.forEach((r, k) => { if (k !== id && lost[r.from] && lost[r.to]) { places += r.places; oneWay.add(k); } });
    oneWay.add(id);
    cutters.set(id, { points, places });
  });
  return { cutters, oneWayIn: [...oneWay].reduce((n, id) => n + map.roads[id].places, 0) };
}

function compare(map, label) {
  const found = S.findBridges(map), slow = slowAnswer(map);
  const fast = new Map(found.bridges.map((b) => [b.road, { points: b.points, places: b.places }]));
  assert.deepEqual([...fast].sort((a, b) => a[0] - b[0]), [...slow.cutters].sort((a, b) => a[0] - b[0]), label);
  assert.equal(found.oneWayIn, slow.oneWayIn, label + ": one way in");
  return slow.cutters.size;
}

// ---------- Small made-up maps ----------
function randomNumbers(seed) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
}

function randomMap(random) {
  const n = 2 + Math.floor(random() * 11), count = Math.floor(random() * n * 1.8) + 1;
  const points = [{ xy: null }];
  for (let i = 1; i < n; i++) points.push({ xy: [random() * 900, random() * 900] });
  const roads = [];
  for (let i = 0; i < count; i++) {     // loops and double roads are allowed: real maps have them
    const from = Math.floor(random() * n), to = Math.floor(random() * n);
    const a = points[from].xy || [0, random() * 900], b = points[to].xy || [0, random() * 900];
    roads.push({ from, to, line: [a, b], length: S.distance(a, b), name: "", kind: "", places: Math.floor(random() * 6), shown: true });
  }
  const buildings = Array.from({ length: Math.floor(random() * 60) }, () => [random() * 900, random() * 900]);
  return { points, roads, unit: "buildings", buildings };
}

test("a map solved by hand", () => {
  // world - A - B - C, with a second road between A and B, and a dead end D off B
  const road = (from, to, places) => ({ from, to, places, line: [[0, 0], [1, 1]], length: 1, shown: true });
  const map = { points: [{}, {}, {}, {}, {}], unit: "buildings",
    roads: [road(0, 1, 1), road(1, 2, 10), road(1, 2, 20), road(2, 3, 5), road(2, 4, 7)] };
  const ranked = S.rankRoads(map);
  assert.deepEqual(ranked.map((b) => [b.road, b.places]), [[0, 42]]);     // only the first road cuts off any building
  assert.deepEqual(S.findBridges(map).bridges.map((b) => b.road).sort(), [0, 3, 4]);
  assert.equal(S.closeRoad(map, 1).places, 0);                             // the double road is safe
});

test("2,000 small random maps: closing every road matches Tarjan", (t) => {
  const random = randomNumbers(7);
  let roads = 0, weak = 0;
  for (let i = 0; i < 2000; i++) {
    const map = randomMap(random);
    weak += compare(map, "map " + i);
    roads += map.roads.length;
  }
  assert.ok(weak > 1000 && weak < roads);
  t.diagnostic(`${roads} roads closed one by one, ${weak} of them cut something off`);
});

test("small random maps: the suggested link is checked against every possible link", (t) => {
  const random = randomNumbers(99);
  let checked = 0, links = 0;
  for (let i = 0; i < 8000; i++) {
    const map = randomMap(random), found = S.findBridges(map), worst = S.rankRoads(map, found)[0];
    if (!worst) continue;
    const got = S.suggestLink(map, worst.road, found);
    const road = map.roads[worst.road], open = slowReach(map, -1), after = slowReach(map, worst.road);
    const before = slowAnswer(map).oneWayIn, sets = [{ best: {}, all: [] }, { best: {}, all: [] }];   // links that spare the buildings, then every link
    for (let a = 1; a < map.points.length; a++) for (let b = 1; b < map.points.length; b++) {
      if (!open[a] || after[a] || !after[b]) continue;
      const p = map.points[a].xy, q = map.points[b].xy, length = S.distance(p, q);
      if ([p, q].some((x) => S.distanceToLine(x, road.line) < S.KEEP_AWAY) || S.lineCrosses(p, q, road.line)) continue;
      links++;
      const gain = before - slowAnswer(S.withLink(map, a, b)).oneWayIn;
      const run = map.buildings.filter((h) => S.distanceToLine(h, [p, q]) < S.HOUSE_WIDTH).length;
      for (const { best, all } of run <= S.FEW_HOUSES ? sets : [sets[1]]) {
        all.push({ gain, length });
        for (const limit of S.LINK_LIMITS) if (length <= limit) best[limit] = Math.max(best[limit] ?? -1, gain);
      }
    }
    const { best, all } = sets.find((s) => s.all.length) || sets[1];
    const most = Math.max(...Object.values(best), -1);
    if (most < 0) { assert.equal(got, null, "map " + i); continue; }
    const limit = S.LINK_LIMITS.find((l) => best[l] >= most / 2);
    const good = all.filter((l) => l.length <= limit && l.gain >= best[limit] * S.NEARLY);
    assert.ok(got.gain >= best[limit] * S.NEARLY, "map " + i);
    assert.ok(Math.abs(got.length - Math.min(...good.map((l) => l.length))) < 1e-9, "map " + i);
    assert.equal(slowReach(S.withLink(map, got.from, got.to), worst.road).filter(Boolean).length, open.filter(Boolean).length);
    checked++;
  }
  assert.ok(checked > 300);
  t.diagnostic(`${checked} suggestions checked against ${links} possible links`);
});

// ---------- Reading a map file ----------
function tinyArea(extra = {}) {
  const spots = [[0.005, 0.001], [0.005, 0.003], [0.0052, 0.004], [0.005, 0.005], [0.005, 0.012], [0.007, 0.005]];
  let a = 0, b = 0;
  const nodes = spots.flatMap(([x, y]) => { x = Math.round(x * 1e6); y = Math.round(y * 1e6); const s = [x - a, y - b]; a = x; b = y; return s; });
  return { load: [0, 0, 0.01, 0.01], show: [0.001, 0.0005, 0.009, 0.009], nodes, buildings: [], water: [], land: [],
    ways: [["Long Road", "residential", [0, 1, 2, 3]], ["Exit Road", "primary", [3, 4]], ["Side Road", "residential", [3, 5]]], ...extra };
}

test("bends are joined, and roads that leave the map lead to the outside world", () => {
  const map = S.buildMap(tinyArea());
  assert.equal(map.roads.length, 3);
  assert.equal(map.points.length, 4);           // outside, one junction and two dead ends
  const exit = map.roads.find((r) => r.name === "Exit Road");
  assert.ok(exit.from === S.OUTSIDE || exit.to === S.OUTSIDE);
});

test("with no buildings we count road points, and with buildings we count buildings", () => {
  const empty = S.buildMap(tinyArea());
  assert.equal(empty.unit, "road points");
  assert.equal(S.rankRoads(empty)[0].places, 3);
  const full = S.buildMap(tinyArea({ buildings: [5100, 2000, 1000, 3100] }));   // one on Long Road, one on Side Road
  assert.equal(full.unit, "buildings");
  assert.equal(S.rankRoads(full)[0].places, 2);
});

test("a road cut by the edge of the map is not a fake dead end", () => {
  // Two roads leave the map. Together they are a loop through the outside world, so neither is weak.
  const area = tinyArea({ ways: [["A", "primary", [3, 4]], ["B", "primary", [0, 1, 2, 3]], ["C", "primary", [0, 6]]] });
  area.nodes.push(5000 - 7000, -2000 - 5000);   // node 6 is west of the map
  assert.equal(S.findBridges(S.buildMap(area)).bridges.length, 0);
});

// ---------- Shortest routes ----------
// The slow, obvious way: keep improving every distance until nothing changes (Bellman-Ford).
function slowDistances(map, start, closed, through) {
  const far = map.points.map((_, i) => (i === start ? 0 : Infinity));
  for (let changed = true; changed;) {
    changed = false;
    map.roads.forEach((r, id) => {
      if (id === closed) return;
      for (const [a, b] of [[r.from, r.to], [r.to, r.from]]) {
        if (a === S.OUTSIDE && a !== start && !through) continue;
        if (far[a] + r.length < far[b] - 1e-9) { far[b] = far[a] + r.length; changed = true; }
      }
    });
  }
  return far;
}

test("the ambulance's route is the shortest one", () => {
  let seed = 7, compared = 0;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let n = 0; n < 600; n++) {
    const size = 3 + Math.floor(random() * 8), points = Array.from({ length: size }, () => ({ xy: [0, 0] }));
    const roads = Array.from({ length: 2 + Math.floor(random() * 14) }, () => ({ from: Math.floor(random() * size), to: Math.floor(random() * size), length: 1 + Math.floor(random() * 90) }));
    const map = { points, roads }, start = Math.floor(random() * size), closed = Math.floor(random() * (roads.length + 1)) - 1, through = random() < 0.5;
    const trip = S.distancesFrom(map, start, closed, through), slow = slowDistances(map, start, closed, through);
    for (let p = 0; p < size; p++) {
      compared++;
      const route = S.routeTo(map, trip, p);
      if (!isFinite(slow[p])) { assert.equal(route, null); continue; }
      assert.ok(Math.abs(trip.far[p] - slow[p]) < 1e-6);
      let here = start, driven = 0;               // drive it, road by road
      for (const { road, forward } of route) {
        assert.notEqual(road, closed);
        const r = roads[road];
        assert.equal(forward ? r.from : r.to, here);
        here = forward ? r.to : r.from; driven += r.length;
      }
      assert.equal(here, p);
      assert.ok(Math.abs(driven - slow[p]) < 1e-6);
    }
  }
  assert.ok(compared > 3000);
});

// ---------- The 3 real places ----------
for (const [id, area] of Object.entries(globalThis.AREAS || {})) {
  test(`${area.name}: closing every real road matches Tarjan`, (t) => {
    const map = S.buildMap(area), found = S.findBridges(map);
    // The quick walk is checked against the slow way on small maps above; here it closes every real road.
    const next = S.neighbours(map), before = S.reachable(map, -1, next), fast = new Map(found.bridges.map((b) => [b.road, b]));
    map.roads.forEach((road, i) => {
      if (!before[road.from]) return assert.ok(!fast.has(i));
      const cut = S.closeRoad(map, i, next, before), b = fast.get(i);
      assert.equal(cut.cutPoints.length, b ? b.points : 0, "road " + i);
      assert.equal(cut.places, b ? b.places : 0, "road " + i);
    });
    t.diagnostic(`${map.roads.length} roads closed one by one, ${found.bridges.length} cut something off, 0 mismatches`);
  });

  test(`${area.name}: the fix really reconnects everything`, () => {
    const map = S.buildMap(area), found = S.findBridges(map), worst = S.rankRoads(map, found)[0];
    const link = S.suggestLink(map, worst.road, found), fixed = S.withLink(map, link.from, link.to);
    assert.ok(S.closeRoad(map, worst.road).cutPoints.length > 0);
    assert.equal(S.closeRoad(fixed, worst.road).cutPoints.length, 0);
    assert.ok(S.houseFinder(map)(map.points[link.from].xy, map.points[link.to].xy) <= S.FEW_HOUSES);
    assert.equal(found.oneWayIn - S.findBridges(fixed).oneWayIn, link.gain);
  });

  test(`${area.name}: the map file is complete and credited`, () => {
    const map = S.buildMap(area), found = S.findBridges(map);
    const lost = map.roads.filter((r) => !found.number[r.from]).reduce((n, r) => n + r.places, 0);
    assert.ok(lost < map.buildings.length * 0.02, `${lost} buildings are on streets joined to nothing`);
    assert.match(area.credit, /OpenStreetMap contributors/);
    assert.ok(area.load[0] < area.show[0] && area.load[1] < area.show[1] && area.load[2] > area.show[2] && area.load[3] > area.show[3]);
  });
}

// ---------- Any town: the live map must be packed the same way as the saved maps ----------
test("a live map gives the same answer as a saved one", () => {
  const Live = require("../live.js"), place = { id: "x", name: "Testville", country: "Nowhere", lat: 10, lon: 20 };
  // One road leaves the loaded area. Past the junction at node 2 there is only one way in.
  const node = (id, lat, lon) => ({ type: "node", id, lat, lon });
  const raw = { osm3s: { timestamp_osm_base: "2026-12-26T00:00:00Z" }, elements: [
    { type: "way", id: 1, nodes: [1, 2, 3], tags: { highway: "primary", name: "Long Road" } },
    { type: "way", id: 2, nodes: [3, 4], tags: { highway: "residential", name: "Side Road" } },
    { type: "way", id: 3, nodes: [3, 5], tags: { highway: "residential" } },
    node(1, 10, 19.9), node(2, 10, 19.99), node(3, 10, 20), node(4, 10.005, 20), node(5, 9.995, 20)] };
  const area = Live.makeArea(place, raw, "10.003,20.0001\n9.997,20.0001\n10.0001,19.995\n50,50\n");
  const map = S.buildMap(area), [worst] = S.rankRoads(map);
  assert.equal(map.buildings.length, 3);             // the one at 50,50 is outside the box
  assert.equal(map.roads[worst.road].name, "Long Road");
  assert.equal(worst.places, 2);
  const bare = S.buildMap(Live.makeArea(place, raw, "10.003,20.0001\n"));     // hardly any buildings drawn: count corners
  assert.equal(bare.unit, "road points");
  assert.equal(S.rankRoads(bare)[0].places, 3);
  assert.throws(() => Live.makeArea(place, { remark: "timed out", elements: [] }, ""));
  const day = 864e5, stamp = (days) => JSON.stringify({ osm3s: { timestamp_osm_base: new Date(1e12 - days * day).toISOString() } });
  Live.checkRoads(stamp(2), 1e12);
  assert.throws(() => Live.checkRoads(stamp(90), 1e12));         // an old copy is refused
  assert.throws(() => Live.checkRoads("{}", 1e12));
  const names = Live.tidyPlaces([{ category: "place", lat: "33.90", lon: "73.39", name: "Murree", display_name: "Murree, Punjab, Pakistan" },
    { category: "boundary", lat: "33.84", lon: "73.41", name: "Murree District", display_name: "Murree District, Punjab, Pakistan" },
    { category: "shop", lat: "1", lon: "1", name: "Murree", display_name: "Murree, Somewhere" }]);
  assert.deepEqual(names.map((p) => p.name + "/" + p.country), ["Murree/Pakistan"]);
});

test("the website never calls buildings people, and says what it is", () => {
  const page = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.match(page, /planning aid, not live emergency advice/);
  assert.match(page, /openstreetmap\.org\/copyright/);
  assert.equal(Object.keys(globalThis.AREAS).length, 4);
  for (const id of Object.keys(globalThis.AREAS)) assert.ok(page.includes(`value="${id}"`), id);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, "app.js"), "utf8"), /\bpeople\b/i);
});

test("the results table in the README is what the code gives", async () => {
  const { table } = await import("../tools/results.mjs");
  assert.ok(fs.readFileSync(path.join(ROOT, "README.md"), "utf8").includes(await table()));
});
