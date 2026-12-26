// Prints the real results as a table for the README.   node tools/results.mjs
import { createRequire } from "node:module";
import { AREAS } from "./areas.mjs";
const S = createRequire(import.meta.url)("../streets.js");
const n = (x) => x.toLocaleString("en-GB");
export async function table() {
  const rows = ["| Area | Weakest street | Buildings cut off | New link | Buildings with only one way in |", "|---|---|---|---|---|"];
  for (const { id } of AREAS) {
    await import(`../data/${id}.js`);
    const area = globalThis.AREAS[id], map = S.buildMap(area), found = S.findBridges(map), worst = S.rankRoads(map, found)[0];
    const link = S.suggestLink(map, worst.road, found), better = S.withLink(map, link.from, link.to);
    rows.push(`| ${area.name}, ${area.country} | ${map.roads[worst.road].name || "Unnamed road"} | ${n(worst.places)} → ${n(S.closeRoad(better, worst.road).places)} | ` +
      `${(link.length / 1000).toFixed(1)} km | ${n(found.oneWayIn)} → ${n(S.findBridges(better).oneWayIn)} |`);
  }
  return rows.join("\n");
}
if (process.argv[1]?.endsWith("results.mjs")) { const t = performance.now(); console.log(await table()); console.log(Math.round(performance.now() - t) + " ms"); }
