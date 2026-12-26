/*
  live.js - gets the map of any town from OpenStreetMap, in the same shape as the files in data/.
    find("Murree")  -> places with that name        (Nominatim, OpenStreetMap's free search)
    get(place)      -> its roads and its buildings  (Overpass, OpenStreetMap's free map server)
*/
(function (root) {
  "use strict";
  const SEARCH = "https://nominatim.openstreetmap.org/search", MAPS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter"];
  const LOOK = 2.2, LOAD = 3;            // km from the middle: what we show, and what we load so the edge makes no fake dead ends
  const ANSWER = 25000, ALL = 90000;     // milliseconds: a server must start answering in 25 s. Slow internet gets 90 s for the rest
  const OLD = 45;                        // the oldest map (in days) we accept
  const SKIP = new Set(["driveway", "parking_aisle", "drive-through"]);      // they only matter to one address
  const ROADS = 'way[highway~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|road|busway)(_link)?$"];out body qt;node(w);out skel qt;';

  const box = (p, km) => {
    const up = km / 111.2, side = up / Math.cos(p.lat * Math.PI / 180);
    return [p.lat - up, p.lon - side, p.lat + up, p.lon + side].map((x) => +x.toFixed(5));
  };
  const steps = (list) => {              // save each coordinate as the step from the one before, like tools/build.mjs
    const out = [];
    let a = 0, b = 0;
    for (const [lat, lon] of list) { const x = Math.round(lat * 1e6), y = Math.round(lon * 1e6); out.push(x - a, y - b); a = x; b = y; }
    return out;
  };

  // The search can answer with a town and its district. Keep one of each, with the towns first.
  function tidyPlaces(answers) {
    const kept = [];
    for (const a of answers) {
      if (!["place", "boundary"].includes(a.category)) continue;
      const p = { lat: +a.lat, lon: +a.lon, name: a.name || a.display_name.split(",")[0], where: a.display_name.split(", ").slice(1) };
      if (kept.some((k) => Math.hypot(k.lat - p.lat, (k.lon - p.lon) * Math.cos(p.lat * Math.PI / 180)) < 0.25)) continue;
      kept.push({ ...p, id: "live-" + p.lat.toFixed(4) + "-" + p.lon.toFixed(4), country: p.where.at(-1) || "" });
    }
    return kept.slice(0, 4);
  }

  async function find(words) {
    const ask = new URLSearchParams({ format: "jsonv2", limit: "8", "accept-language": "en", q: words });
    const reply = await fetch(SEARCH + "?" + ask, { signal: AbortSignal.timeout(15000) });
    if (!reply.ok) throw new Error("search " + reply.status);
    return tidyPlaces(await reply.json());
  }

  // The servers are free and sometimes busy. Ask the main one, then the backup, then the main one again.
  async function overpass(query, check = () => {}) {
    let problem;
    for (const server of [MAPS[0], MAPS[1], MAPS[0]]) {
      try {
        const stop = new AbortController();
        let clock = setTimeout(() => stop.abort(), ANSWER);
        const reply = await fetch(server, { method: "POST", body: new URLSearchParams({ data: query }), signal: stop.signal });
        clearTimeout(clock);
        if (!reply.ok) throw new Error("map " + reply.status);
        clock = setTimeout(() => stop.abort(), ALL);
        const text = await reply.text();
        clearTimeout(clock);
        check(text);
        return text;
      } catch (e) { problem = e; await new Promise((go) => setTimeout(go, 1500)); }
    }
    throw problem;
  }
  // A backup server can be behind, or run out of time halfway. Then its map has streets missing.
  function checkRoads(text, now = Date.now()) {
    const map = JSON.parse(text), made = Date.parse(map.osm3s?.timestamp_osm_base);
    if (map.remark) throw new Error(map.remark);
    if (!(now - made < OLD * 864e5)) throw new Error("this map is too old");
  }

  function makeArea(place, map, buildings) {
    if (map.remark) throw new Error(map.remark);           // the server ran out of time, so the map is not complete
    const spots = new Map(), index = new Map(), nodes = [], ways = [];
    for (const e of map.elements) if (e.type === "node") spots.set(e.id, [e.lat, e.lon]);
    const numberOf = (id) => { if (!index.has(id)) { index.set(id, nodes.length); nodes.push(spots.get(id)); } return index.get(id); };
    for (const e of map.elements) {
      if (e.type !== "way") continue;
      const t = e.tags || {};
      if (t.area === "yes" || SKIP.has(t.service)) continue;
      ways.push([t["name:en"] || t.name || t.ref || "", (t.highway || "").replace("_link", "").replace("_", " "), e.nodes.filter((n) => spots.has(n)).map(numberOf)]);
    }
    const load = box(place, LOAD);
    const homes = buildings.split("\n").map((l) => l.split(",").map(Number))
      .filter(([a, b]) => a >= load[0] && a <= load[2] && b >= load[1] && b <= load[3]).sort((a, b) => a[0] - b[0]);
    // In many places volunteers have drawn the roads but hardly any buildings. Counting those few would
    // give a false "all is well", so then we count street corners instead (streets.js does that by itself).
    const enough = homes.length >= ways.length;
    return { id: place.id, name: place.name, country: place.country, live: true, show: box(place, LOOK), load,
      mapDate: (map.osm3s?.timestamp_osm_base || "").slice(0, 10), credit: "© OpenStreetMap contributors, ODbL 1.0",
      nodes: steps(nodes), ways, buildings: enough ? steps(homes) : [], water: [], rivers: [], land: [] };
  }

  async function get(place) {
    const where = `[timeout:24][bbox:${box(place, LOAD).join(",")}];`;
    const map = await overpass("[out:json]" + where + ROADS, checkRoads);
    const buildings = await overpass('[out:csv(::lat,::lon;false;",")]' + where + "way[building];out center qt;",
      (text) => { if (/[<{]/.test(text.slice(0, 200))) throw new Error("not a list"); });
    return makeArea(place, JSON.parse(map), buildings);
  }

  const api = { find, get, checkRoads, makeArea, tidyPlaces, box };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Live = api;
})(typeof self !== "undefined" ? self : this);
