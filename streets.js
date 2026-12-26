/*
  streets.js - all the maths. No drawing here, so the tests can use the same file.

  The idea: a map of roads is a "graph".
    - A POINT is a junction or a dead end.
    - A ROAD is one stretch of road between two points.
    - Point 0 is special: it means "the rest of the world". Every road that leaves
      the area we loaded is joined to it, so the edge of the map never looks like a dead end.
*/
(function (root) {
  "use strict";
  const OUTSIDE = 0;
  const MAX_HOUSE_GAP = 150;      // metres: a building further than this from any road is left out
  const LINK_LIMITS = [500, 1000, 2000, 4000];   // metres: try short new links first
  const NEARLY = 0.9;             // take the shortest link that helps at least 90% as many places as the best one
  const HOUSE_WIDTH = 10;         // metres: a link this close to the middle of a building runs over it
  const FEW_HOUSES = 2;           // a link may touch this many buildings at most, if there is any other choice
  const KEEP_AWAY = 50;           // metres: a new link must not hug the closed road

  // ---------- Small geometry helpers (x and y are in metres) ----------
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  function distanceToPiece(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], size = dx * dx + dy * dy;
    const t = size ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / size)) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  }

  function piecesCross(a, b, c, d) {
    const side = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
    return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
  }

  function lineCrosses(a, b, line) {
    for (let i = 1; i < line.length; i++) if (piecesCross(a, b, line[i - 1], line[i])) return true;
    return false;
  }

  function distanceToLine(p, line) {
    let best = Infinity;
    for (let i = 1; i < line.length; i++) best = Math.min(best, distanceToPiece(p, line[i - 1], line[i]));
    return best;
  }

  const lengthOf = (line) => line.reduce((sum, p, i) => sum + (i ? distance(line[i - 1], p) : 0), 0);

  // ---------- 1. Turn a saved map into points and roads ----------
  function unpack(numbers) {      // coordinates are saved as steps from the one before
    const out = [];
    let lat = 0, lon = 0;
    for (let i = 0; i < numbers.length; i += 2) out.push([(lat += numbers[i]) / 1e6, (lon += numbers[i + 1]) / 1e6]);
    return out;
  }

  function buildMap(area) {
    const [south, west, north, east] = area.load;
    const middle = (south + north) / 2 * Math.PI / 180;
    const toXY = ([lat, lon]) => [(lon - west) * 111320 * Math.cos(middle), (north - lat) * 111200];
    const spots = unpack(area.nodes);
    const xy = spots.map(toXY);
    const inside = spots.map(([lat, lon]) => lat >= south && lat <= north && lon >= west && lon <= east);

    // Cut every street into tiny pieces. Pieces fully outside the loaded area are dropped.
    const pieces = [], touching = new Map(), seen = new Set();
    const touch = (n, id) => touching.has(n) ? touching.get(n).push(id) : touching.set(n, [id]);
    area.ways.forEach(([, , nodes], way) => {
      for (let i = 1; i < nodes.length; i++) {
        const a = nodes[i - 1], b = nodes[i];
        if (a === b || (!inside[a] && !inside[b])) continue;
        const key = a < b ? a + "-" + b : b + "-" + a;
        if (seen.has(key)) continue;
        seen.add(key);
        pieces.push({ a, b, way });
        touch(a, pieces.length - 1);
        touch(b, pieces.length - 1);
      }
    });

    // A node is a real point if it is not just a bend (a bend has exactly 2 pieces).
    const points = [{ xy: null }];
    const pointOf = new Map();
    const makePoint = (n) => {
      if (!inside[n]) return OUTSIDE;
      if (!pointOf.has(n)) { pointOf.set(n, points.length); points.push({ xy: xy[n] }); }
      return pointOf.get(n);
    };
    const isPoint = (n) => !inside[n] || touching.get(n).length !== 2;

    // Join the pieces between two points into one road.
    const roads = [], used = new Uint8Array(pieces.length);
    const follow = (start, first) => {
      const nodes = [start], metres = new Map();
      let here = start, id = first;
      for (;;) {
        used[id] = 1;
        const p = pieces[id], next = p.a === here ? p.b : p.a;
        metres.set(p.way, (metres.get(p.way) || 0) + distance(xy[here], xy[next]));
        nodes.push(next);
        here = next;
        if (isPoint(here) || here === start) break;
        id = touching.get(here).find((t) => !used[t]);
        if (id === undefined) break;
      }
      const longest = (part) => {       // name the road after its longest part
        const sums = new Map();
        for (const [way, m] of metres) { const v = area.ways[way][part]; if (v) sums.set(v, (sums.get(v) || 0) + m); }
        return [...sums].sort((x, y) => y[1] - x[1])[0]?.[0] || "";
      };
      const line = nodes.map((n) => xy[n]);
      roads.push({ from: makePoint(start), to: makePoint(here), line, length: lengthOf(line),
        name: longest(0), kind: longest(1), places: 0 });
    };
    for (const [n, list] of touching) if (isPoint(n)) for (const id of list) if (!used[id]) follow(n, id);
    for (let id = 0; id < pieces.length; id++) if (!used[id]) follow(pieces[id].a, id);   // rings with no junction

    const map = { points, roads, toXY, unit: "buildings", buildings: unpack(area.buildings).map(toXY), leftOut: 0 };
    countPlaces(map);
    const a = toXY([north, west]), b = toXY([south, east]), c = toXY([area.show[2], area.show[1]]), d = toXY([area.show[0], area.show[3]]);
    map.loadBox = [a[0], a[1], b[0], b[1]];
    map.showBox = [c[0], c[1], d[0], d[1]];
    for (const r of roads) r.shown = r.line.some(([x, y]) => x >= c[0] && x <= d[0] && y >= c[1] && y <= d[1]);
    return map;
  }

  // Give every building to its nearest road. No buildings on the map? Then count road points.
  function countPlaces(map) {
    if (!map.buildings.length) { map.unit = "road points"; return; }
    const cell = MAX_HOUSE_GAP, grid = new Map();
    map.roads.forEach((road, id) => {
      for (let i = 1; i < road.line.length; i++) {
        const [a, b] = [road.line[i - 1], road.line[i]];
        for (let x = Math.floor(Math.min(a[0], b[0]) / cell); x <= Math.floor(Math.max(a[0], b[0]) / cell); x++)
          for (let y = Math.floor(Math.min(a[1], b[1]) / cell); y <= Math.floor(Math.max(a[1], b[1]) / cell); y++) {
            const key = x + "," + y;
            if (!grid.has(key)) grid.set(key, []);
            grid.get(key).push([id, a, b]);
          }
      }
    });
    map.buildingRoad = map.buildings.map((p) => {
      let best = MAX_HOUSE_GAP, road = -1;
      const cx = Math.floor(p[0] / cell), cy = Math.floor(p[1] / cell);
      for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++)
        for (const [id, a, b] of grid.get(x + "," + y) || []) {
          const d = distanceToPiece(p, a, b);
          if (d < best) { best = d; road = id; }
        }
      if (road < 0) map.leftOut++; else map.roads[road].places++;
      return road;
    });
  }

  function neighbours(map) {
    const list = map.points.map(() => []);
    map.roads.forEach((r, id) => { list[r.from].push([r.to, id]); if (r.to !== r.from) list[r.to].push([r.from, id]); });
    return list;
  }

  // ---------- 2. The plain way: close a road, walk everywhere you can, see what is left ----------
  function reachable(map, closed = -1, next = neighbours(map)) {
    const seen = new Uint8Array(map.points.length), queue = [OUTSIDE];
    seen[OUTSIDE] = 1;
    while (queue.length) for (const [to, id] of next[queue.pop()]) if (id !== closed && !seen[to]) { seen[to] = 1; queue.push(to); }
    return seen;
  }

  function closeRoad(map, closed, next = neighbours(map), before = reachable(map, -1, next)) {
    const after = reachable(map, closed, next), cutPoints = [], cutRoads = [];
    let places = 0;
    for (let p = 1; p < after.length; p++) if (before[p] && !after[p]) cutPoints.push(p);
    if (cutPoints.length) map.roads.forEach((r, id) => {
      if (id === closed || !before[r.from] || after[r.from]) return;
      cutRoads.push(id);
      places += r.places;
    });
    if (map.unit === "road points") places = cutPoints.length;
    return { places, cutPoints, cutRoads, onRoad: map.roads[closed].places };
  }

  // ---------- 3. The clever way: Tarjan's bridge-finding algorithm ----------
  /*
    Walk through the map from the outside world and number each point as you first meet it.
    low[p] = the smallest number you can get back to from p, or from anything found after p,
    without going back along the road you came in on. If a point can't get back past its own
    entrance (low[child] > number[parent]), that entrance road is a "bridge": the only way in.
    One walk checks every road at once.
  */
  function findBridges(map, next = neighbours(map)) {
    const n = map.points.length, number = new Int32Array(n), low = new Int32Array(n);
    const parent = new Int32Array(n).fill(-1), entrance = new Int32Array(n).fill(-1);
    const step = new Int32Array(n), order = [], stack = [OUTSIDE];
    let count = 1;
    number[OUTSIDE] = low[OUTSIDE] = count;
    order.push(OUTSIDE);
    while (stack.length) {
      const p = stack[stack.length - 1];
      if (step[p] < next[p].length) {
        const [to, id] = next[p][step[p]++];
        if (id === entrance[p]) continue;
        if (number[to]) low[p] = Math.min(low[p], number[to]);
        else {
          parent[to] = p; entrance[to] = id;
          number[to] = low[to] = ++count;
          order.push(to); stack.push(to);
        }
      } else {
        stack.pop();
        if (parent[p] >= 0) low[parent[p]] = Math.min(low[parent[p]], low[p]);
      }
    }

    // Add up what lies beyond each point. A road belongs to whichever end was found later.
    const beyond = new Float64Array(n), beyondPoints = new Int32Array(n);
    map.roads.forEach((r) => { if (number[r.from]) beyond[number[r.from] > number[r.to] ? r.from : r.to] += r.places; });
    for (let i = order.length - 1; i > 0; i--) {
      const p = order[i];
      beyondPoints[p]++;
      beyondPoints[parent[p]] += beyondPoints[p];
      beyond[parent[p]] += beyond[p];
    }

    // group[p]: points that stay joined whichever single road closes share a group.
    const group = new Int32Array(n).fill(-1), groupTop = [OUTSIDE], bridges = [];
    group[OUTSIDE] = 0;
    for (let i = 1; i < order.length; i++) {
      const p = order[i], road = entrance[p];
      if (low[p] > number[parent[p]]) {
        group[p] = groupTop.length;
        groupTop.push(p);
        const places = map.unit === "road points" ? beyondPoints[p] : beyond[p] - map.roads[road].places;
        bridges.push({ road, places, points: beyondPoints[p], far: p });
      } else group[p] = group[parent[p]];
    }

    // "One way in" = everything that some single road could cut off, or that sits on such a road.
    let oneWayIn = 0;
    if (map.unit === "road points") for (const g of group) oneWayIn += g > 0;
    else map.roads.forEach((r) => { if (group[r.from] > 0 || group[r.to] > 0) oneWayIn += r.places; });
    return { bridges, group, groupTop, parent, entrance, number, oneWayIn };
  }

  function rankRoads(map, found = findBridges(map)) {
    return found.bridges.filter((b) => map.roads[b.road].shown !== false && b.places > 0)
      .sort((a, b) => b.places - a.places || b.points - a.points || a.road - b.road);
  }

  // ---------- 4. Fix it: the one new link that gives the most places a second way in ----------
  function withLink(map, from, to) {
    const line = [map.points[from].xy, map.points[to].xy];
    const link = { from, to, line, length: lengthOf(line), name: "New link", kind: "new", places: 0, shown: true };
    return { ...map, roads: [...map.roads, link] };
  }

  // Every place on the loop that the new link makes, except places that already had two ways in.
  function gainFinder(map, found) {
    const { group, groupTop, parent, entrance } = found, depth = groupTop.map(() => 0);
    const up = groupTop.map((p) => (p === OUTSIDE ? -1 : group[parent[p]]));
    const own = groupTop.map(() => 0);
    if (map.unit === "road points") group.forEach((g) => { if (g >= 0) own[g]++; });
    else map.roads.forEach((r) => {
      const a = group[r.from], b = group[r.to];
      if (a >= 0) own[a === b ? a : up[a] === b ? a : b] += r.places;    // a bridge counts with its far side
    });
    for (let g = 1; g < up.length; g++) depth[g] = depth[up[g]] + 1;      // parents always come first
    return (from, to) => {
      let a = group[from], b = group[to], gain = 0;
      while (a !== b) { if (depth[a] < depth[b]) [a, b] = [b, a]; gain += own[a]; a = up[a]; }
      return gain;
    };
  }

  // Which buildings would a straight link run over? Buildings are sorted into squares to make this quick.
  function houseFinder(map, cell = 50) {
    const grid = new Map();
    for (const b of map.buildings) {
      const key = Math.floor(b[0] / cell) + "," + Math.floor(b[1] / cell);
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(b);
    }
    return (a, b, stopAfter = Infinity) => {
      const steps = Math.ceil(distance(a, b) / cell) || 1, squares = new Set();
      for (let i = 0; i <= steps; i++) {
        const cx = Math.floor((a[0] + (b[0] - a[0]) * i / steps) / cell), cy = Math.floor((a[1] + (b[1] - a[1]) * i / steps) / cell);
        for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) squares.add(x + "," + y);
      }
      let hit = 0;
      for (const key of squares) for (const h of grid.get(key) || []) if (distanceToPiece(h, a, b) < HOUSE_WIDTH && ++hit > stopAfter) return hit;
      return hit;
    };
  }

  function suggestLink(map, closed, found = findBridges(map)) {
    const houses = houseFinder(map);
    return findLink(map, closed, found, (a, b) => houses(a, b, FEW_HOUSES) <= FEW_HOUSES) || findLink(map, closed, found, () => true);
  }

  function findLink(map, closed, found, allowed) {
    const cut = closeRoad(map, closed).cutPoints;
    if (!cut.length) return null;
    const tries = [];
    const isCut = new Set(cut), gainOf = gainFinder(map, found), road = map.roads[closed];
    const away = map.points.map((p, i) => i !== OUTSIDE && distanceToLine(p.xy, road.line) >= KEEP_AWAY);
    const rest = [];
    for (let p = 1; p < map.points.length; p++) if (found.number[p] && !isCut.has(p) && away[p]) rest.push(p);
    for (const limit of LINK_LIMITS) {
      const grid = new Map(), key = (x, y) => x + "," + y;
      for (const p of rest) {
        const [x, y] = map.points[p].xy, k = key(Math.floor(x / limit), Math.floor(y / limit));
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(p);
      }
      // Look twice: first for the most places helped, then for the shortest link that does nearly as well.
      const look = (fits) => {
        for (const from of cut) {
          if (!away[from]) continue;
          const a = map.points[from].xy, cx = Math.floor(a[0] / limit), cy = Math.floor(a[1] / limit);
          for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++)
            for (const to of grid.get(key(x, y)) || []) {
              const b = map.points[to].xy, length = distance(a, b);
              if (length <= limit) fits(from, to, length, () => !lineCrosses(a, b, road.line) && allowed(a, b));
            }
        }
      };
      let top = -1, best = null;
      look((from, to, length, clear) => { const g = gainOf(from, to); if (g > top && clear()) top = g; });
      look((from, to, length, clear) => {
        if (top < 0 || (best && length >= best.length)) return;
        const gain = gainOf(from, to);
        if (gain >= top * NEARLY && clear()) best = { from, to, gain, length, limit, top };
      });
      if (best) tries.push(best);
    }
    // Take the shortest limit that still does at least half as well as the best link of any length.
    const most = Math.max(...tries.map((t) => t.top));
    return tries.find((t) => t.top >= most / 2) || null;
  }

  // ---------- 5. How far is everything? Dijkstra's shortest-path algorithm ----------
  // Always walk on from the nearest place not finished yet. `through` = may we drive through the outside world?
  function distancesFrom(map, start, closed = -1, through = true, next = neighbours(map)) {
    const far = new Float64Array(map.points.length).fill(Infinity), by = new Int32Array(map.points.length).fill(-1);
    const heap = [[0, start]];            // smallest distance on top
    far[start] = 0;
    while (heap.length) {
      const [d, p] = heap[0], last = heap.pop();
      if (heap.length) {
        let i = 0;
        for (;;) {
          let c = 2 * i + 1;
          if (c >= heap.length) break;
          if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
          if (heap[c][0] >= last[0]) break;
          heap[i] = heap[c]; i = c;
        }
        heap[i] = last;
      }
      if (d > far[p] || (p === OUTSIDE && p !== start && !through)) continue;
      for (const [to, id] of next[p]) {
        const total = d + map.roads[id].length;
        if (id === closed || total >= far[to]) continue;
        far[to] = total; by[to] = id;
        let i = heap.length;
        heap.push(null);
        while (i && heap[(i - 1) >> 1][0] > total) { heap[i] = heap[(i - 1) >> 1]; i = (i - 1) >> 1; }
        heap[i] = [total, to];
      }
    }
    return { far, by };
  }

  // The roads to drive along, in order, from the start of `trip` to a point. null = no way there.
  function routeTo(map, trip, point) {
    if (!isFinite(trip.far[point])) return null;
    const steps = [];
    while (trip.by[point] >= 0) {
      const id = trip.by[point], r = map.roads[id], forward = r.to === point;
      steps.push({ road: id, forward });
      point = forward ? r.from : r.to;
    }
    return steps.reverse();
  }

  const api = { OUTSIDE, LINK_LIMITS, NEARLY, KEEP_AWAY, buildMap, unpack, neighbours, reachable, closeRoad, findBridges,
    rankRoads, suggestLink, distancesFrom, routeTo, houseFinder, FEW_HOUSES, HOUSE_WIDTH, withLink, gainFinder, distance, distanceToLine, lineCrosses };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Streets = api;
})(typeof self !== "undefined" ? self : this);
