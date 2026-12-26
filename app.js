/* app.js - draws the night map and runs the buttons. The maths is in streets.js. */
(function () {
  "use strict";
  const S = Streets, $ = (id) => document.getElementById(id);
  const canvas = $("map"), pen = canvas.getContext("2d");
  const C = { sea: "#0c1626", land: "#1a2131", water: "#0c1626", small: "#343f54", main: "#53617c", light: [255, 210, 122], dark: [66, 40, 48],
    red: "#ff5a4f", green: "#3ddc84", blue: "#6fb1ff", white: "#f5f5f7", ink: "#0a0d14" };
  const MAIN = new Set(["motorway", "trunk", "primary", "secondary", "tertiary"]);
  const FEW = 20;                                   // fewer buildings than this: good news, not a story
  const LONGEST_LINK = S.LINK_LIMITS.at(-1);
  const WAVE = 1900, DRIVE = 3400;                  // how long the lights and the ambulance take (milliseconds)

  let map = null, area = null, found = null, ranked = [], next = null, open = null, shapes = null;
  let state = { step: "start" };                    // start, normal (the road is open), closed (it is shut), draw (your turn), fixed (a link was added)
  let view = { x: 0, y: 0, scale: 1 }, xray = false;
  let lights = null, ambulance = null;              // the two moving things
  let story = 0;                                    // the timer that moves the story on by itself
  let move = null, timer = 0;                       // move = where the map is gliding to

  const count = (n) => Math.round(n).toLocaleString("en-GB");
  const corners = () => map.unit === "road points";      // too few buildings on this map, so we count street corners
  const thing = () => (corners() ? "street corners" : "buildings");
  const unit = (n) => count(n) + " " + (n === 1 ? thing().replace(/s$/, "") : thing());
  const metres = (m) => (m < 950 ? Math.max(10, Math.round(m / 10) * 10) + " m" : (m / 1000).toFixed(1) + " km");
  const clamp = (n) => Math.min(1, Math.max(0, n));
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.hidden;
  const loud = (name) => name.replace(/^Unnamed/, "the unnamed");

  // Many small roads have no name, so say which named road they join.
  function nameOf(id) {
    const road = map.roads[id];
    if (road.name) return road.name;
    const seen = new Set([road.from, road.to]);
    let edge = [...seen];
    for (let hop = 0; hop < 4; hop++) {
      const later = [];
      for (const p of edge) if (p !== S.OUTSIDE) for (const [to, r] of next[p]) {
        if (map.roads[r].name) return "Unnamed road near " + map.roads[r].name;
        if (!seen.has(to)) { seen.add(to); later.push(to); }
      }
      edge = later;
    }
    return "Unnamed road";
  }

  // ---------- Shapes that never change ----------
  function trace(path, line, close) {
    line.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
    if (close) path.closePath();
  }
  const roadsPath = (ids) => { const p = new Path2D(); for (const id of ids) trace(p, map.roads[id].line); return p; };

  let lamps = [];                         // every light: [where, its road]
  function prepare() {
    lamps = corners() ? map.points.slice(1).map((p, i) => [p.xy, next[i + 1][0]?.[1] ?? -1]) : map.buildings.map((p, i) => [p, map.buildingRoad[i]]);
    const lines = (list) => list.map((l) => S.unpack(l).map(map.toXY));
    map.land = lines(area.land); map.water = lines(area.water); map.rivers = lines(area.rivers);
    const land = new Path2D(), water = new Path2D(), rivers = new Path2D(), ids = map.roads.map((_, i) => i);
    map.land.forEach((l) => trace(land, l, true));
    map.water.forEach((l) => trace(water, l, true));
    map.rivers.forEach((l) => trace(rivers, l));
    shapes = { land, water, rivers, big: roadsPath(ids.filter((i) => MAIN.has(map.roads[i].kind))), small: roadsPath(ids.filter((i) => !MAIN.has(map.roads[i].kind))) };
    // Weak roads in 5 groups, from "few buildings depend on it" to "many"
    const weak = found.bridges.filter((b) => b.places > 0), most = Math.log(Math.max(2, ...weak.map((b) => b.places)));
    shapes.weak = ["#ffe08a", "#ffc163", "#ff9f43", "#ff6a3a", "#ff3b30"].map((colour, g) => ({ colour, size: 1.6 + g,
      path: roadsPath(weak.filter((b) => Math.min(4, Math.floor(5 * Math.log(b.places) / most)) === g).map((b) => b.road)) }));
  }

  // ---------- Drawing ----------
  function draw() {
    if (!map) return;
    const now = performance.now(), ratio = Math.min(2, window.devicePixelRatio || 1), w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); }
    const { x, y, scale } = view, px = (n) => n / scale;
    const toMap = () => pen.setTransform(ratio * scale, 0, 0, ratio * scale, ratio * (w / 2 - x * scale), ratio * (h / 2 - y * scale));
    const stroke = (path, colour, size, dash = []) => { pen.setLineDash(dash.map(px)); pen.strokeStyle = colour; pen.lineWidth = px(size); pen.stroke(path); };
    const [x0, y0, x1, y1] = map.loadBox, near = Math.min(3, Math.max(1, scale / 0.12));     // roads get thicker as you zoom in

    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.globalAlpha = 1;
    pen.fillStyle = map.land.length ? C.sea : C.land; pen.fillRect(0, 0, canvas.width, canvas.height);
    toMap();
    pen.lineCap = pen.lineJoin = "round";
    pen.save();
    pen.beginPath(); pen.rect(x0, y0, x1 - x0, y1 - y0); pen.clip();
    pen.fillStyle = C.land; pen.fill(shapes.land);
    pen.fillStyle = C.water; pen.fill(shapes.water);
    stroke(shapes.rivers, C.water, 2);
    stroke(shapes.small, C.small, 1.1 * near); stroke(shapes.big, C.main, 1.9 * near);
    drawLights(now, w, h, ratio, toMap);
    // Fade out softly at the edge of the map we loaded.
    const back = map.land.length ? "12,22,38" : "26,33,49", soft = 0.06 * Math.min(x1 - x0, y1 - y0);
    for (const [a, b, c, d] of [[x0, 0, x0 + soft, 0], [x1, 0, x1 - soft, 0], [0, y0, 0, y0 + soft], [0, y1, 0, y1 - soft]]) {
      const fade = pen.createLinearGradient(a, b, c, d);
      fade.addColorStop(0, `rgba(${back},1)`); fade.addColorStop(1, `rgba(${back},0)`);
      pen.fillStyle = fade; pen.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
    if (xray) for (const g of shapes.weak) { pen.globalAlpha = .25; stroke(g.path, g.colour, g.size * 3); pen.globalAlpha = 1; stroke(g.path, g.colour, g.size); }

    if (state.step === "normal") { const road = roadsPath([state.road]); pen.globalAlpha = .3; stroke(road, C.blue, 16); pen.globalAlpha = 1; stroke(road, "#fff", 5); }
    else if (state.road !== undefined) {
      const mended = state.step === "fixed" && state.showAfter;
      if (state.cut.cutPoints.length) {
        pen.globalAlpha = mended ? .35 : .6 * clamp((now - lights.start) / WAVE);
        stroke(state.cutPath, mended ? C.green : C.red, 1.3 * near);
        pen.globalAlpha = 1;
      }
      const road = roadsPath([state.road]);
      stroke(road, C.ink, 9); stroke(road, C.red, 5);
      if (mended) {
        const grown = clamp((now - lights.start) / 700), [a, b] = state.line, link = new Path2D();
        trace(link, [a, [a[0] + (b[0] - a[0]) * grown, a[1] + (b[1] - a[1]) * grown]]);
        pen.globalAlpha = .3; stroke(link, C.green, 14); pen.globalAlpha = 1; stroke(link, C.green, 5);
        for (const p of state.line) dot(p, 6, C.green);
      }
    }
    if (state.step === "draw") {
      if (state.picks.length) ring(map.points[state.picks[0]].xy, LONGEST_LINK);
      for (const p of state.picks) dot(map.points[p].xy, 8, C.blue);
    }
    drawAmbulance(now);
    const shut = state.road !== undefined && state.step !== "normal", middle = state.road !== undefined && middleOf(map.roads[state.road].line);
    if (shut) { flood(middle); cross(middle); }
    pen.restore();
    drawLabels(shut, middle);

    function dot(p, r, colour) { pen.beginPath(); pen.arc(p[0], p[1], px(r), 0, 7); pen.fillStyle = colour; pen.fill(); pen.setLineDash([]); pen.lineWidth = px(2.5); pen.strokeStyle = "#fff"; pen.stroke(); }
    function ring(p, r) { const path = new Path2D(); path.arc(p[0], p[1], r, 0, 7); stroke(path, "rgba(111,177,255,.4)", 1.5, [6, 8]); }
    function flood(p) {                 // blue water round the closed road
      const age = lights ? now - lights.start : 1e9;
      pen.fillStyle = "rgba(64,150,255,.3)"; pen.beginPath(); pen.arc(p[0], p[1], px(30 * clamp(age / 500)), 0, 7); pen.fill();
      for (const late of [0, 500, 1000]) {
        const t = (age - late) / 1200;
        if (t > 0 && t < 1) { const wave = new Path2D(); wave.arc(p[0], p[1], px(20 + 46 * t), 0, 7); pen.globalAlpha = 1 - t; stroke(wave, "#58a6ff", 3); pen.globalAlpha = 1; }
      }
    }
    // Short words next to things on the map, so nobody has to guess.
    function drawLabels(shut, middle) {
      const tags = [], t = ambulance ? clamp((now - ambulance.start) / DRIVE) : 0, narrow = w <= 760;
      if (state.step === "normal") tags.push([middle, "The only road in", "#fff", "#111"]);
      if (shut && state.step !== "draw") tags.push([middle, state.cut.cutPoints.length ? "Road flooded" : "Road closed", "#e5342b", "#fff"]);
      if (state.step === "fixed" && state.showAfter) tags.push([middleOf(state.line), "New road", C.green, "#08240f"]);
      if (ambulance) {
        tags.push([ambulance.target, t < 1 ? "Help needed here" : ambulance.arrives ? "Help arrived" : "No help can arrive", t < 1 ? "#8b5cf6" : ambulance.arrives ? C.green : C.red, t === 1 && ambulance.arrives ? "#08240f" : "#fff"]);
        if (t < 1 && !narrow) tags.push([along(ambulance.line, (1 - (1 - t) ** 2) * ambulance.length).point, "Ambulance", "#1d4ed8", "#fff"]);
      }
      pen.setTransform(ratio, 0, 0, ratio, 0, 0);
      pen.font = `600 ${narrow ? 12 : 14}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      pen.textBaseline = "middle";
      const free = freeSpace(), high = narrow ? 24 : 28, placed = [];
      for (const [p, words, back, ink] of tags) {
        const sx = (p[0] - x) * scale + w / 2, sy = (p[1] - y) * scale + h / 2, wide = pen.measureText(words).width + 20;
        let left = sx + 22, top = sy - high / 2;
        if (left + wide > w - 8 || (ambulance && p === ambulance.target && sx - 22 - wide > free.left + 6)) left = sx - 22 - wide;
        if (left < free.left + 6) left = Math.max(left, free.left + 6);
        while (placed.some(([a, b, c]) => left < a + c && left + wide > a && Math.abs(top - b) < high + 2)) top += high + 4;
        placed.push([left, top, wide]);
        pen.fillStyle = back; pen.beginPath(); pen.roundRect(left, top, wide, high, high / 2); pen.fill();
        pen.fillStyle = ink; pen.fillText(words, left + 10, top + high / 2 + .5);
      }
    }
    function cross(p) {                  // the "road closed" sign, with its name
      dot(p, 14, "#e5342b");
      const s = px(5), [a, b] = p, path = new Path2D();
      path.moveTo(a - s, b - s); path.lineTo(a + s, b + s); path.moveTo(a + s, b - s); path.lineTo(a - s, b + s);
      stroke(path, "#fff", 3);
    }
    function drawAmbulance(now) {
      if (!ambulance) return;
      const t = clamp((now - ambulance.start) / DRIVE), done = 1 - (1 - t) ** 2, at = along(ambulance.line, done * ambulance.length);
      const trail = new Path2D(); trace(trail, at.line);
      pen.globalAlpha = .3; stroke(trail, C.blue, 9); pen.globalAlpha = 1; stroke(trail, C.blue, 3.5);
      const target = ambulance.target, waiting = !ambulance.arrives, arrived = ambulance.arrives && t === 1;
      const wave = (now / 900) % 1;
      if (t < 1) { pen.globalAlpha = 1 - wave; const r = new Path2D(); r.arc(target[0], target[1], px(10 + 26 * wave), 0, 7); stroke(r, "#fff", 2); pen.globalAlpha = 1; }
      dot(target, 9, arrived ? C.green : waiting && t === 1 ? C.red : "#8b5cf6");
      if (t < 1) { pen.globalAlpha = .35; pen.beginPath(); pen.arc(at.point[0], at.point[1], px(24), 0, 7); pen.fillStyle = Math.floor(now / 160) % 2 ? "#3b82ff" : "#ff3b30"; pen.fill(); pen.globalAlpha = 1; }
      if (waiting && t === 1) return;    // it is under the "road closed" sign now
      dot(at.point, 13, "#fff");
      const s = px(6.5), k = px(4); pen.fillStyle = "#e5342b";
      pen.fillRect(at.point[0] - s, at.point[1] - k / 2, 2 * s, k); pen.fillRect(at.point[0] - k / 2, at.point[1] - s, k, 2 * s);
    }
  }

  // Every building is a small light. Lights go off (or on) in a wave that starts at the road (or the new link).
  function drawLights(now, w, h, ratio, toMap) {
    const { x, y, scale } = view, size = Math.max(1.5, 6 * scale), glow = size + Math.min(5, size * 1.8), past = now - (lights ? lights.start : 0);
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    const [r, g, b] = C.light, [r2, g2, b2] = C.dark, on = [], off = [], between = [], unknown = [];
    lamps.forEach(([p, road]) => {
      const sx = (p[0] - x) * scale + w / 2, sy = (p[1] - y) * scale + h / 2;
      if (sx < -9 || sy < -9 || sx > w + 9 || sy > h + 9) return;
      if (road < 0 || !open[map.roads[road].from]) return unknown.push([sx, sy]);   // not by a road we can follow
      let level = 1;
      if (lights && road >= 0 && lights.wait[road] >= 0) {
        const t = clamp((past - lights.wait[road] * (WAVE - 300)) / 300);
        level = lights.on ? (lights.back[road] ? t : 0) : 1 - t;
      }
      (level === 1 ? on : level === 0 ? off : between).push([sx, sy, level]);
    });
    const paint = (list, colour, s) => { pen.fillStyle = colour; for (const [a, c] of list) pen.fillRect(a - s / 2, c - s / 2, s, s); };
    paint(unknown, "#4a5468", size);
    paint(off, `rgb(${r2},${g2},${b2})`, size);
    if (!xray) paint(on, `rgba(${r},${g},${b},.13)`, glow);
    paint(on, `rgba(${r},${g},${b},${xray ? .22 : .9})`, size);       // dimmer when the weak roads are showing
    for (const one of between) paint([one], `rgb(${[r2 + (255 - r2) * one[2], g2 + (255 - g2) * one[2], b2 + (235 - b2) * one[2]].map(Math.round)})`, size * 1.7);
    toMap();
  }

  function middleOf(line) { return along(line, lengthOf(line) / 2).point; }
  function lengthOf(line) { return line.reduce((n, p, i) => n + (i ? S.distance(line[i - 1], p) : 0), 0); }
  function along(line, wanted) {          // the first `wanted` metres of a line
    const out = [line[0]];
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], d = S.distance(a, b);
      if (wanted <= d && d) { const p = [a[0] + (b[0] - a[0]) * wanted / d, a[1] + (b[1] - a[1]) * wanted / d]; out.push(p); return { line: out, point: p }; }
      wanted -= d; out.push(b);
    }
    return { line: out, point: line.at(-1) };
  }

  // One loop runs everything that moves, and stops when nothing does.
  function play() {
    cancelAnimationFrame(timer);
    const frame = () => {
      const now = performance.now();
      if (move) {
        const t = clamp((now - move.start) / 800), e = 1 - (1 - t) ** 3, { from, to } = move;
        view = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, scale: from.scale * (to.scale / from.scale) ** e };
        if (t === 1) move = null;
      }
      draw(); countUp(now);
      if (move || (lights && now - lights.start < WAVE + 60) || (ambulance && now - ambulance.start < DRIVE + 60)) timer = requestAnimationFrame(frame);
    };
    frame();
  }
  function countUp(now) {
    if (!state.counting) return;
    const { from, to } = state.counting, t = lights ? clamp((now - lights.start) / WAVE) : 1;
    $("big-number").textContent = count(from + (to - from) * t);
  }

  // ---------- Moving the map ----------
  function freeSpace() {                  // the part of the map that the panel does not cover
    const c = canvas.getBoundingClientRect(), p = $("panel").getBoundingClientRect(), wide = p.top < c.bottom - 60 && p.left < c.right && p.bottom > c.top + 60;
    return { left: wide && c.width > 760 ? p.right - c.left : 0, top: c.width > 760 ? 70 : state.step === "draw" ? 54 : 0, bottom: c.width > 760 ? 0 : 84 };
  }
  function boxView([x0, y0, x1, y1], padding = canvas.clientWidth > 760 ? 56 : 30) {
    const f = freeSpace(), w = canvas.clientWidth - f.left, h = canvas.clientHeight - f.top - f.bottom;
    const scale = Math.min(1.2, Math.max(60, w - 2 * padding) / Math.max(1, x1 - x0), Math.max(60, h - 2 * padding) / Math.max(1, y1 - y0));
    return { x: (x0 + x1) / 2 - f.left / 2 / scale, y: (y0 + y1) / 2 - (f.top - f.bottom) / 2 / scale, scale };
  }
  function boxOf(lines) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const l of lines) for (const [x, y] of l) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
    return b;
  }
  function goTo(target) {
    if (still()) { view = target; move = null; return draw(); }
    move = { from: { ...view }, to: target, start: performance.now() };
    play();
  }
  const home = () => boxView(map.showBox, 10);
  function zoomBy(times, at = [canvas.clientWidth / 2, canvas.clientHeight / 2]) {
    move = null;
    const dx = at[0] - canvas.clientWidth / 2, dy = at[1] - canvas.clientHeight / 2, scale = Math.min(3, Math.max(0.02, view.scale * times));
    view = { x: view.x + dx / view.scale - dx / scale, y: view.y + dy / view.scale - dy / scale, scale };
    keepOnMap(); draw();
  }
  function keepOnMap() {
    const [x0, y0, x1, y1] = map.loadBox, side = freeSpace().left / 2 / view.scale;
    view.x = Math.min(x1, Math.max(x0 - side, view.x)); view.y = Math.min(y1, Math.max(y0, view.y));
  }

  const fingers = new Map();
  let travelled = 0;
  const spot = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  canvas.addEventListener("pointerdown", (e) => {
    if (!fingers.size) travelled = 0;
    fingers.set(e.pointerId, spot(e));
    try { canvas.setPointerCapture(e.pointerId); } catch { /* the pointer has already gone */ }
    move = null;
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!fingers.has(e.pointerId) || !map) return;
    const old = [...fingers.values()], was = fingers.get(e.pointerId), now = spot(e);
    fingers.set(e.pointerId, now);
    travelled += S.distance(was, now);
    if (old.length === 1) {
      if (travelled < 6) return;
      view.x -= (now[0] - was[0]) / view.scale; view.y -= (now[1] - was[1]) / view.scale;
      keepOnMap(); draw();
    } else {
      travelled = 99;
      const two = [...fingers.values()], centre = [(two[0][0] + two[1][0]) / 2, (two[0][1] + two[1][1]) / 2];
      zoomBy(S.distance(two[0], two[1]) / Math.max(1, S.distance(old[0], old[1])), centre);
    }
  });
  canvas.addEventListener("pointerup", (e) => {
    const at = spot(e), single = fingers.size === 1;
    fingers.delete(e.pointerId);
    if (single && travelled < 6 && map) pick(at);
  });
  canvas.addEventListener("pointercancel", (e) => fingers.delete(e.pointerId));
  canvas.addEventListener("wheel", (e) => {      // pinch on a trackpad, or Ctrl/Cmd + scroll. Plain scrolling moves the page.
    if (!map || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    zoomBy(Math.exp(-e.deltaY * 0.01), spot(e));
  }, { passive: false });
  $("zoom-in").onclick = () => map && zoomBy(1.6);
  $("zoom-out").onclick = () => map && zoomBy(1 / 1.6);
  $("zoom-all").onclick = () => map && goTo(home());
  $("xray").onclick = () => { xray = !xray; $("xray").setAttribute("aria-pressed", xray); $("legend").hidden = !xray; draw(); };
  let lastWidth = 0;
  new ResizeObserver(() => { if (map && lastWidth && lastWidth !== canvas.clientWidth && state.step === "start") view = home(); lastWidth = canvas.clientWidth; draw(); }).observe(canvas);

  function pick([sx, sy]) {
    const p = [view.x + (sx - canvas.clientWidth / 2) / view.scale, view.y + (sy - canvas.clientHeight / 2) / view.scale];
    if (state.step === "draw") return pickEnd(p);
    let best = 16 / view.scale, id = -1;
    map.roads.forEach((r, i) => { const d = S.distanceToLine(p, r.line); if (d < best) { best = d; id = i; } });
    if (id >= 0) close(id, false);
  }

  // ---------- The lights and the ambulance ----------
  function startLights(on, from, wholeMap, lit) {
    const reach = S.distancesFrom(wholeMap, from, state.road, false).far, wait = new Float64Array(map.roads.length).fill(-1), back = new Uint8Array(map.roads.length);
    let most = 1;
    const far = (id) => { const d = Math.min(reach[map.roads[id].from], reach[map.roads[id].to]); return isFinite(d) ? d : 0; };
    for (const id of state.cut.cutRoads) most = Math.max(most, far(id));
    for (const id of state.cut.cutRoads) { wait[id] = far(id) / most; back[id] = lit ? lit[map.roads[id].from] : 0; }
    lights = { on, wait, back, start: performance.now() + (still() ? -1e9 : 250) };
  }

  // The ambulance drives from outside the map to the far end of the cut-off area.
  function sendAmbulance(wholeMap, closed, watch, stops = closed < 0) {
    ambulance = null;
    const trip = S.distancesFrom(wholeMap, S.OUTSIDE, closed);
    if (!isFinite(trip.far[state.target])) return;
    let line = [];
    let before = 0, passed = false;                    // metres driven before we meet the road (or link) to watch
    for (const { road, forward } of S.routeTo(wholeMap, trip, state.target)) {
      let part = wholeMap.roads[road].line;
      if (!forward) part = [...part].reverse();
      if (road === watch) { passed = true; if (stops) { line.push(...along(part, lengthOf(part) / 2).line); break; } }
      if (!passed) before += lengthOf(part);
      line.push(...part);
    }
    // Skip the long drive before the interesting part.
    const [x0, y0, x1, y1] = boxOf(state.cut.cutRoads.map((r) => map.roads[r].line)), skip = before - Math.max(700, 0.3 * Math.hypot(x1 - x0, y1 - y0));
    if (skip > 0) { const cut = along(line, skip), rest = line.slice(cut.line.length - 1); line = [cut.point, ...rest]; }
    ambulance = { line, length: lengthOf(line), target: map.points[state.target].xy, arrives: !stops, start: performance.now() + (still() ? -1e9 : 300), km: trip.far[state.target] };
  }

  function farEnd(cut, from) {            // the cut-off junction that is furthest away and has buildings by it
    const { far } = S.distancesFrom(map, from, state.road, false, next);
    let best = cut.cutPoints[0], most = -1;
    for (const p of cut.cutPoints) if (isFinite(far[p]) && far[p] > most && next[p].some(([, r]) => corners() || map.roads[r].places)) { most = far[p]; best = p; }
    return best;
  }

  // ---------- The steps ----------
  function close(id, zoom, told = false) {
    clearTimeout(story);
    const cut = S.closeRoad(map, id, next, open), r = map.roads[id], isCut = new Set(cut.cutPoints);
    state = { step: "closed", story: told, road: id, cut, joined: open[r.from], cutPath: roadsPath(cut.cutRoads) };
    lights = ambulance = null;
    if (cut.cutPoints.length) {
      const near = isCut.has(r.to) ? r.to : r.from;
      state.target = farEnd(cut, near);
      startLights(false, near, map);
      sendAmbulance(map, -1, id);
      state.counting = { from: 0, to: cut.places };
    } else if (state.joined && r.from !== S.OUTSIDE && r.to !== S.OUTSIDE && r.from !== r.to) {
      state.detour = S.distancesFrom(map, r.from, id, false, next).far[r.to];
    }
    show();
    if (zoom) goTo(cutView([])); else play();
  }
  // Step 1: a normal day. The road is open and the ambulance gets through.
  function normalDay() {
    clearTimeout(story);
    if (!ranked.length || ranked[0].places < (corners() ? FEW / 2 : FEW)) { state = { step: "safe" }; lights = ambulance = null; show(); return goTo(home()); }
    openStory();
    if (!still()) story = setTimeout(() => { if (state.step === "normal") close(state.road, true, true); }, DRIVE + 1500);
  }
  function openStory() {
    const id = ranked[0].road, r = map.roads[id], cut = S.closeRoad(map, id, next, open), near = cut.cutPoints.includes(r.to) ? r.to : r.from;
    state = { step: "normal", road: id, cut };
    lights = null;
    state.target = farEnd(cut, near);
    sendAmbulance(map, -1, id, false);
    show(); goTo(cutView([]));
  }
  const cutView = (more) => boxView(boxOf([map.roads[state.road].line, ...state.cut.cutRoads.map((r) => map.roads[r].line), ...more]));

  function computerLink() {
    if (state.computer === undefined) state.computer = S.suggestLink(map, state.road, found);
    return state.computer;
  }
  function fix() {
    const link = computerLink();
    if (!link) { state.none = true; return show(); }
    build(link, false);
  }
  function build(link, mine) {
    const better = S.withLink(map, link.from, link.to), line = better.roads.at(-1).line, lit = S.reachable(better, state.road);
    const wet = [...map.land, ...map.water, ...map.rivers].some((l) => S.lineCrosses(line[0], line[1], l));
    if (!lit[state.target]) state.target = state.cut.cutPoints.find((p) => lit[p]) ?? state.target;
    const isCut = new Set(state.cut.cutPoints), from = isCut.has(link.from) ? link.from : link.to;
    // Draw the link from the side that can still be reached.
    Object.assign(state, { step: "fixed", showAfter: true, mine, link, wet, better, lit, from, line: isCut.has(link.from) ? [line[1], line[0]] : line,
      houses: S.houseFinder(map)(line[0], line[1]), stillCut: S.closeRoad(better, state.road).places, oneWayAfter: S.findBridges(better).oneWayIn });
    showSide(true);
    goTo(cutView([line]));
  }
  function showSide(after) {
    state.showAfter = after;
    ambulance = null;
    if (after) {
      startLights(true, state.from, state.better, state.lit);
      if (state.lit[state.target]) sendAmbulance(state.better, state.road, state.better.roads.length - 1);
      state.counting = { from: 0, to: state.cut.places - state.stillCut };
    } else {
      startLights(false, state.from, map);
      sendAmbulance(map, -1, state.road);
      state.counting = { from: 0, to: state.cut.places };
    }
    show(); play();
  }

  // Your turn: tap two junctions to build your own link.
  function yourTurn() {
    Object.assign(state, { step: "draw", picks: [], problem: "", showAfter: false, counting: null });
    ambulance = null;
    show();
    if (state.link) startLights(false, state.from, map);
    goTo(cutView([]));
  }
  function pickEnd(p) {
    let best = 34 / view.scale, id = -1;
    map.points.forEach((q, i) => { if (!i || !open[i]) return; const d = S.distance(p, q.xy); if (d < best) { best = d; id = i; } });
    if (id < 0) { state.problem = "Tap closer to a road junction."; return show(); }
    const road = map.roads[state.road].line, isCut = new Set(state.cut.cutPoints), [first] = state.picks;
    state.problem = "";
    if (S.distanceToLine(map.points[id].xy, road) < S.KEEP_AWAY) state.problem = "That is too close to the closed road. A flood could block both.";
    else if (first === undefined) state.picks = [id];
    else if (isCut.has(first) === isCut.has(id)) { state.picks = [id]; state.problem = "Both ends are on the same side. Join the dark side to the bright side."; }
    else if (S.distance(map.points[first].xy, map.points[id].xy) > LONGEST_LINK) state.problem = "That road is longer than " + metres(LONGEST_LINK) + ". Try somewhere closer.";
    else if (S.lineCrosses(map.points[first].xy, map.points[id].xy, road)) state.problem = "That road crosses the closed road. Go another way.";
    else return build({ from: first, to: id, length: S.distance(map.points[first].xy, map.points[id].xy) }, true);
    show(); draw();
  }

  function restart() { clearTimeout(story); looking++; state = { step: "start" }; lights = ambulance = null; say(""); show(); goTo(home()); $("town").value = ""; if (innerWidth > 760) $("town").focus(); }

  function show() {
    const { step } = state, start = step === "start", fixed = step === "fixed", drawing = step === "draw", numbers = [];
    const set = (id, text) => { $(id).textContent = text; };
    let kicker = placeName(), mood = "", title = "", text = "", note = "", big = null, mainText = "", mineText = "";
    if (start) {
      title = "";
    } else if (step === "safe") {
      const worst = ranked[0];
      kicker = placeName(); mood = "good"; title = "Good news: no single road cuts off many buildings.";
      text = worst ? "Even the weakest road here cuts off only " + unit(worst.places) + "." : "Every place on this map has another way round.";
      note = "We checked " + count(map.roads.length) + " roads and " + (corners() ? "every corner" : unit(map.buildings.length)) + ". The map may be missing some.";
      mainText = "Check another place"; mineText = worst ? "Show me that road" : "";
    } else if (step === "normal") {
      kicker = placeName() + ": a normal day"; title = "The ambulance gets through.";
      text = "It has to use " + loud(nameOf(state.road)) + ". There is no other way.";
      mainText = "Now flood the road";
    } else {
      const { cut, road } = state, name = nameOf(road), worst = ranked[0] && ranked[0].road === road;
      title = name;
      if (!state.joined) {
        kicker = "Road closed";
        text = "On this map, this street isn’t joined to any other road that leads out. The map may be missing a piece.";
      } else if (!cut.cutPoints.length) {
        kicker = "Road closed, nothing cut off"; mood = "good";
        text = isFinite(state.detour ?? Infinity) ? "There is another way round. It is about " + metres(state.detour) + " long."
          : "There is another way round.";
      } else if (step === "closed") {
        kicker = state.story ? "Then the road floods" : worst ? "The weakest street" : "You closed this road"; mood = "bad";
        title = "The ambulance is stuck.";
        text = name.replace(/^Unnamed/, "The unnamed") + " was the only way in. No ambulance can drive to the dark area.";
        big = [cut.places, thing() + " cut off", ""];
        if (cut.onRoad) note = "Not counted: " + unit(cut.onRoad) + " on the closed stretch itself.";
        if (state.none) note = "We found no sensible new road within " + metres(LONGEST_LINK) + ". ";
        else mainText = "How can we fix it?";
        if (corners()) note = "Few buildings are on the map here, so each light is a street corner.";
      } else if (drawing) {
        kicker = "Your turn"; title = "Beat the computer";
        text = state.picks.length ? "Now tap a junction on the other side of the closed road, within " + metres(LONGEST_LINK) + "."
          : "Build one new road. Tap a junction in the dark area, then one in the bright area.";
        note = state.problem;
        mainText = "Show me the computer’s answer";
      } else {
        const after = state.showAfter, saved = cut.places - state.stillCut;
        kicker = after ? (state.mine ? "Your new road" : state.story ? "The fix: one new road" : "One new road") : "Before"; mood = after ? "good" : "bad";
        title = after ? (saved === cut.places ? "Help can get through again." : "Help can reach some of them.") : "The ambulance is stuck.";
        text = after ? "If " + loud(name) + " floods, one new road of " + metres(state.link.length) + " gives a second way in." : "Without the new road, there is no other way in.";
        big = after ? [saved, thing() + " can be reached again", "good"] : [cut.places, thing() + " cut off", ""];
        if (after) {
          if (state.mine) {
            numbers.push(["Your road", metres(state.link.length)]);
            const other = computerLink();
            if (other) numbers.push(["The computer’s road", metres(other.length)]);
          }
          if (state.mine) numbers.push(["Still only one way in, whole map", count(state.oneWayAfter), "was " + count(found.oneWayIn)]);
          if (state.mine) {
            const other = computerLink(), better = other && S.withLink(map, other.from, other.to);
            if (better) note = verdict(state.oneWayAfter, S.findBridges(better).oneWayIn, state.link.length, other.length, state.houses) + " ";
          }
        }
        const warn = [];
        if (area.live && after) note += "We can’t see water on this map, so check that it doesn’t cross any. ";
        if (state.wet) warn.push("crosses water (so it needs a bridge)");
        if (state.houses) warn.push("runs over or right beside " + unit(state.houses));
        if (after) note += (warn.length ? "This road " + warn.join(" and ") + ". " : "") + "This is only an idea. An engineer must check it.";
        mainText = "Check another place";
        mineText = state.mine ? "Try again" : "Can you find a better road?";
      }
    }
    set("kicker", kicker); $("kicker").className = "kicker " + mood;
    set("title", title); set("text", text); set("note", note);
    $("panel").classList.toggle("busy", !start);
    $("big").hidden = !big; $("big").className = "big " + (big ? big[2] : "");
    if (big) { set("big-label", big[1]); if (!lights || still()) set("big-number", count(big[0])); }
    $("main").hidden = !mainText; $("main").disabled = false; set("main", mainText);
    $("mine").hidden = !mineText; set("mine", mineText);
    $("again").hidden = start || fixed || step === "safe"; $("toggle").hidden = !fixed; $("more").hidden = step !== "closed" || state.story || !rowsReady;
    $("key").hidden = drawing || start;
    $("home").hidden = !start; $("panel").hidden = start;
    document.body.className = "at-" + step;
    [...$("steps").children].forEach((dot, i) => { dot.className = i < ["normal", "closed", "fixed"].indexOf(step) + 1 ? "on" : ""; });
    $("steps").hidden = start || drawing || step === "safe" || (!state.story && step !== "normal");
    $("before").setAttribute("aria-pressed", !state.showAfter); $("after").setAttribute("aria-pressed", !!state.showAfter);
    document.querySelector(".map").classList.toggle("drawing", drawing);
    $("hint").hidden = !drawing;
    if (drawing) set("hint", state.problem || (state.picks.length ? "Now tap a junction on the other side" : "Tap a junction in the dark area"));
    $("numbers").replaceChildren(...numbers.map(([label, value, was]) => {
      const box = document.createElement("div"), dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = label; dd.textContent = value;
      if (was) { const small = document.createElement("small"); small.textContent = " " + was; dd.append(small); }
      box.append(dt, dd);
      return box;
    }));
    canvas.setAttribute("aria-label", "Road map of " + area.name + ". " + title + ". " + (big ? unit(big[0]) + (big[2] ? " reconnected. " : " cut off. ") : "") + text);
  }

  // Compare the two links in the way that matters: how many buildings still have one way in, then how long the link is.
  function verdict(mine, computer, myLength, itsLength, houses) {
    const helps = mine < computer * 1.02, shorter = myLength < itsLength;
    if (houses > S.FEW_HOUSES) return "Your road runs over buildings, so the computer would not allow it.";
    if (helps && shorter) return "You beat the computer: your road is shorter and helps about as many buildings, or more.";
    if (mine < computer) return "You helped more buildings than the computer, with a longer road.";
    if (shorter) return "Your road is shorter, but the computer’s gives more buildings a second way in.";
    return "The computer wins this time.";
  }

  let rowsReady = false;
  function fillList() {           // one line per street name, so one long road doesn't fill the list
    const names = new Set(ranked.length ? [nameOf(ranked[0].road)] : []), rows = [];
    for (const b of ranked) {
      const name = nameOf(b.road);
      if (names.has(name)) continue;
      names.add(name);
      const li = document.createElement("li"), button = document.createElement("button"), number = document.createElement("span");
      button.type = "button"; button.textContent = name; number.textContent = count(b.places);
      button.append(number); button.onclick = () => close(b.road, true);
      li.append(button); rows.push(li);
      if (rows.length === 4) break;
    }
    rowsReady = rows.length > 0;
    $("list").replaceChildren(...rows);
  }

  $("main").onclick = () => {
    if (state.step === "normal") return close(state.road, true, true);
    if (state.step === "closed" || state.step === "draw") return fix();
    restart();
  };
  $("mine").onclick = () => (state.step === "safe" ? close(ranked[0].road, true) : yourTurn());
  $("again").onclick = $("brand").onclick = restart;
  $("before").onclick = () => showSide(false);
  $("after").onclick = () => showSide(true);

  $("check").onclick = () => {
    const bridges = new Map(found.bridges.map((b) => [b.road, b.points])), all = open.reduce((n, x) => n + x, 0);
    let wrong = 0;
    map.roads.forEach((r, id) => {
      const lost = open[r.from] ? all - S.reachable(map, id, next).reduce((n, x) => n + x, 0) : 0;
      if (lost !== (bridges.get(id) || 0)) wrong++;
    });
    $("check-result").textContent = `Closed ${count(map.roads.length)} roads one by one. ${count(bridges.size)} of them cut something off. ` +
      (wrong ? `${count(wrong)} answers did not match.` : "Every answer matched the clever method.");
  };

  // ---------- Choosing a place ----------
  let looking = 0;                       // goes up with every new search, so an old slow answer is ignored
  const placeName = () => area.name + (area.country && !area.name.includes(area.country) ? ", " + area.country : "");
  function say(words, busy = false) {
    $("status").textContent = words; $("status").classList.toggle("busy", busy);
    $("go").disabled = busy; $("choices").hidden = true; $("examples").hidden = busy;
  }

  function showPlace(id, tell) {            // put a map on the screen, and start the story if asked
    area = AREAS[id]; map = S.buildMap(area); next = S.neighbours(map); open = S.reachable(map, -1, next);
    found = S.findBridges(map, next); ranked = S.rankRoads(map, found);
    state = { step: "start" }; lights = ambulance = move = null;
    $("check-result").textContent = "";
    prepare(); fillList();
    const [y, m, d] = area.mapDate.split("-").map(Number);
    $("date").textContent = y ? new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "today";
    $("check").disabled = false;
    show();
    view = home(); draw();
    if (tell) normalDay();
  }

  function example(id, tell) {
    const mine = ++looking;
    const ready = () => { if (mine === looking) { say(""); showPlace(id, tell); } };
    if (globalThis.AREAS && AREAS[id]) return ready();
    const file = document.createElement("script");
    file.src = "data/" + id + ".js"; file.onload = ready;
    file.onerror = () => { file.remove(); if (mine === looking) say("That map did not load. Check your internet and try again."); };
    document.head.append(file);
  }

  async function checkTown(place) {
    const mine = ++looking;
    say("Getting the roads of " + place.name + "…", true);
    const slow = setTimeout(() => {      // don't leave anyone staring at an empty screen
      if (mine !== looking) return;
      say("Still getting " + place.name + ". The free map server is slow, so this can take a minute.", true);
      $("examples").hidden = false;
    }, 9000);
    try {
      if (!AREAS[place.id]) AREAS[place.id] = await Live.get(place);
      if (mine !== looking) return;
      if (!AREAS[place.id].ways.length) { delete AREAS[place.id]; return say("We found no roads there. Try a bigger town nearby."); }
      say("Closing every road, one by one…", true);
      setTimeout(() => { if (mine === looking) { say(""); showPlace(place.id, true); } }, 60);
    } catch (problem) {
      if (mine === looking) say("The free map server is too busy right now. Try again in a minute, or watch an example.");
    } finally { clearTimeout(slow); }
  }

  $("search").addEventListener("submit", async (e) => {
    e.preventDefault();
    const words = $("town").value.trim();
    if (!words) { say("Type a town first, for example Banff."); return $("town").focus(); }
    // Places we already have open at once, without the internet.
    const saved = [...$("examples").querySelectorAll("button")].find((b) => b.textContent.split(",")[0].replace("Isle of ", "").toLowerCase() === words.split(",")[0].replace(/^isle of /i, "").trim().toLowerCase());
    if (saved && (!words.includes(",") || saved.textContent.toLowerCase().includes(words.split(",").at(-1).trim().toLowerCase()))) return example(saved.value, true);
    const mine = ++looking;
    $("town").blur();
    say("Looking for " + words + "…", true);
    let places;
    try { places = await Live.find(words); }
    catch { if (mine === looking) say("The search is not answering. Check your internet, or watch an example."); return; }
    if (mine !== looking) return;
    if (!places.length) return say("We couldn’t find “" + words + "”. Check the spelling, or add the country.");
    if (places.length === 1) return checkTown(places[0]);
    say("Which one?");
    $("examples").hidden = true; $("choices").hidden = false;
    $("choices").replaceChildren(...places.map((p) => {
      const button = document.createElement("button"), small = document.createElement("small");
      button.type = "button"; button.textContent = p.name;
      small.textContent = [...new Set([p.where[0], p.where.at(-1)])].filter(Boolean).join(", ");
      button.append(small); button.onclick = () => checkTown(p);
      return button;
    }));
  });
  for (const button of $("examples").querySelectorAll("button")) button.onclick = () => example(button.value, true);
  example("portland", false);
})();
