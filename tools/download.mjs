// Step 1: download the raw OpenStreetMap data.   node tools/download.mjs [area id ...]
// It is saved in tools/raw/ and is only needed to rebuild the files in data/.
import { mkdirSync, writeFileSync } from "node:fs";
import { AREAS, loadBox } from "./areas.mjs";

// Only the main server: a mirror once sent us an old copy with streets missing.
const SERVER = "https://overpass-api.de/api/interpreter";
const raw = new URL("./raw/", import.meta.url);
mkdirSync(raw, { recursive: true });
const wanted = process.argv.slice(2);

// Three small requests are kinder to the free server than one big one.
const ROADS = 'way[highway~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|road|busway)(_link)?$"]->.r;.r out count;.r out body qt;node(w.r)->.n;.n out count;.n out skel qt;';
const BUILDINGS = "(way[building];relation[building];)->.b;.b out count;.b out tags center qt;";
const WATER = '(way[natural=water];relation[natural=water];way[natural=coastline];way[waterway~"^(river|canal|stream)$"];)->.w;.w out count;.w out geom qt;';

async function ask(area, what, name) {
  const query = `[out:json][timeout:90][bbox:${loadBox(area).join(",")}];${what}`;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const reply = await fetch(SERVER, { method: "POST", signal: AbortSignal.timeout(100000),
        headers: { "User-Agent": "weakest-street-student-project/1.0", "Content-Type": "application/x-www-form-urlencoded" },
        body: "data=" + encodeURIComponent(query) });
      if (!reply.ok) throw new Error("HTTP " + reply.status);
      const json = JSON.parse(await reply.text());
      if (json.remark) throw new Error(json.remark);
      const promised = json.elements.filter((e) => e.type === "count").reduce((n, e) => n + Number(e.tags.total), 0);
      const things = json.elements.filter((e) => e.type !== "count");
      if (things.length !== promised) throw new Error(`only ${things.length} of ${promised} things arrived`);
      console.log(`${area.id} ${name}: ${things.length} things`);
      return { time: json.osm3s.timestamp_osm_base, things };
    } catch (problem) {
      console.log(`${area.id} ${name}, try ${attempt}: ${problem.message}`);
      await new Promise((go) => setTimeout(go, 5000 * attempt));
    }
  }
  throw new Error(`Could not download ${area.id} ${name}. Try again later.`);
}

for (const area of AREAS.filter((a) => !wanted.length || wanted.includes(a.id))) {
  const parts = [await ask(area, ROADS, "roads"), await ask(area, BUILDINGS, "buildings"), await ask(area, WATER, "water")];
  writeFileSync(new URL(area.id + ".json", raw), JSON.stringify({
    osm3s: { timestamp_osm_base: parts[0].time }, elements: parts.flatMap((p) => p.things) }));
}
