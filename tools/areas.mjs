// The areas on the website. Boxes are [south, west, north, east].
// "show" is what you see first. "margin" (in km: south, west, north, east) is the extra ring we
// also load around it, because cutting the map right at the edge would create fake dead ends.
// Eastbourne has a big southern margin: its coast road goes on for kilometres before it ends.
export const AREAS = [
  { id: "portland", name: "Isle of Portland", country: "United Kingdom", show: [50.510, -2.485, 50.590, -2.405], margin: [2, 2, 2, 2] },
  { id: "eastbourne", name: "Eastbourne, Lower Hutt", country: "New Zealand", show: [-41.315, 174.880, -41.255, 174.925], margin: [14, 5, 2, 5] },
  { id: "masiphumelele", name: "Masiphumelele, Cape Town", country: "South Africa", show: [-34.142, 18.355, -34.112, 18.395], margin: [2, 2, 2, 2] },
  { id: "banff", name: "Banff", country: "Canada", show: [51.155, -115.60, 51.195, -115.53], margin: [2, 2, 2, 2] },
];

export function loadBox({ show: [s, w, n, e], margin }) {
  const lat = (km) => km / 111.2, lon = (km) => lat(km) / Math.cos(((s + n) / 2) * Math.PI / 180);
  const [south, west, north, east] = margin;
  return [s - lat(south), w - lon(west), n + lat(north), e + lon(east)].map((x) => +x.toFixed(5));
}
