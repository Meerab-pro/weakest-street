# Weakest Street

Some neighbourhoods have only one road in. If it floods or is blocked, an ambulance can't reach them. This website finds the road that cuts off the most buildings, and suggests one new link that would help.

> **This is a planning aid, not live emergency advice.** In an emergency, call your local emergency number.

## How to open it

**Live website:** https://meerab-pro.github.io/weakest-street/

**How to use it:** type your town and press **Check**. The story plays by itself: an ambulance gets through, the road floods, and you see how many buildings are cut off. Then press **How can we fix it?**

You can also watch one of the 4 saved examples. They are in `data/`, so they work without the internet if you download the project and double-click `index.html`.

More to try:

- **Can you find a better road?** Tap two junctions to build your own road and compare it with the computer's.
- **Show all weak roads** colours every road by how many buildings depend on it. Tap any road to close it.

## Results

| Area | Weakest street | Buildings cut off | New link | Buildings with only one way in |
|---|---|---|---|---|
| Isle of Portland, United Kingdom | Portland Road | 8,200 → 0 | 2.7 km | 11,411 → 8,095 |
| Eastbourne, Lower Hutt, New Zealand | Marine Drive | 2,353 → 0 | 3.1 km | 9,283 → 7,147 |
| Masiphumelele, Cape Town, South Africa | Unnamed road | 259 → 0 | 0.2 km | 3,572 → 3,497 |
| Banff, Canada | Bow River Bridge | 658 → 0 | 0.4 km | 1,073 → 850 |

These are for the example maps saved on 26 December 2026. "New link" is the length of a straight line. A test checks that this table matches the code.

Two answers agree with what is written elsewhere. Wikipedia says the A354 (the causeway that Portland Road leads onto) is the only land access to Portland. It also says heavy seas over Marine Drive once cut Eastbourne off. We found no such check for Masiphumelele or Banff.

## How it works

- **The map becomes a graph.** Junctions and dead ends are points. Each stretch of road between them is a line.
- **Finding weak roads.** A road is weak if closing it splits the map. Tarjan's bridge-finding algorithm finds them all in one walk through the map.
- **Ranking.** Every building belongs to its nearest road, if that is within 150 m. We count the buildings that get cut off. Buildings on the closed stretch itself are not counted. If a map has no buildings, we count "road points" (junctions and dead ends).
- **No fake dead ends.** We load a bigger area than we show. Every road that leaves the loaded area is joined to one point called "the outside world". This mattered: with too small a map, Eastbourne's coast road looked like a second way out, and Marine Drive was missed.
- **The new link.** We try straight lines between junctions on both sides, up to 500 m first, then 1, 2 and 4 km. We stop at the shortest limit that does at least half as well as the best one. Within it we take the shortest link that does at least 90% as well as the best. Links stay 50 m away from the closed road, and run over 2 buildings at most if there is any other choice.

- **The ambulance.** It takes the shortest route (Dijkstra's algorithm) from outside the map to the far end of the cut-off area. The lights go out in the order you would reach them by road.

## How we checked it

```bash
node --test tests/
```

This needs [Node.js](https://nodejs.org) 22 or newer. The tests:

- close every road, one by one, on 2,000 small random maps (13,650 roads) and compare with the algorithm;
- close every road on the 4 real maps (7,868 roads) and compare again;
- check the ambulance's routes on 600 small random maps against a slower method, and drive each one road by road;
- check 874 suggested links against every possible link on small random maps;
- check that the suggested link really reconnects everything on the 4 real maps.

In the last run there were no mismatches. The website also has a **Close every road** button that repeats the check in front of you.

## Limits

- **Any town you search uses free public servers** (Nominatim for the name, Overpass for the map). They can be slow or busy. We load about 6 km across, without rivers or the sea, so a suggested road might cross water.
- **Some towns have few buildings on the map.** Then we count street corners instead, and the site says so.
- **The lights show who can be reached by road.** They are not real power cuts. Grey dots are buildings we can't connect to a road, and they are never counted.
- **The ambulance is a demonstration.** It doesn't start from a real ambulance station.
- **Buildings are not residents.** A shed counts the same as a block of flats, and some buildings are missing from the map.
- **It doesn't know which roads flood.** It only knows which roads have no way round.
- **A road drawn as two lines (one for each direction) counts as two roads.** One flood could close both, so we can miss a weak road.
- **A new link is only an idea.** It ignores hills, land owners, nature and cost. It can cross water, and the site says so when it does.
- **Roads are treated as open both ways.** One-way streets, gates, private roads and weight limits are ignored. Driveways, car park lanes, tracks and paths are left out.
- **Roads that leave the map are assumed to connect** to each other somewhere outside.
- **OpenStreetMap is made by volunteers.** Roads can be missing or wrong.
- We checked the phone layout in a browser at phone size, not on a real phone.

## Sources

- **Map data:** © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the Open Database Licence (ODbL). The files in `data/` are made from it, so the same licence applies to them. Downloaded with the [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API).
- **Algorithm:** R. E. Tarjan (1974), "A note on finding the bridges of a graph", *Information Processing Letters* 2(6), 160–161. https://doi.org/10.1016/0020-0190(74)90003-9. We checked the publication record, but did not read the paper itself.
- **Real-life checks:** Wikipedia, [Isle of Portland](https://en.wikipedia.org/wiki/Isle_of_Portland) and [Eastbourne, New Zealand](https://en.wikipedia.org/wiki/Eastbourne,_New_Zealand), opened on 26 December 2026.

## How AI helped

The student chose this idea from a list that AI suggested, and asked for a stronger version when the first design looked too simple. Claude Code (Claude Opus 5.6, by Anthropic) suggested the problem, the main flow, the algorithm and the checks. It wrote the code, the tests, the design and the first draft of this file, and picked the example areas and the rules for choosing a link.

AI also made mistakes that the checks caught: one download had streets missing, the first Eastbourne map was too small, and one suggested link ran over 87 buildings. All three were fixed.

**What the student checked** (tick only what you really did):

- [ ] I ran the tests.
- [ ] I closed some roads myself and the result made sense.
- [ ] I compared one weak street with another map.
- [ ] I can explain the algorithm in my own words.

## What's in the folder

| File | What it is |
|---|---|
| `index.html`, `style.css`, `app.js` | The page, how it looks, and the buttons and drawing |
| `streets.js` | All the maths |
| `live.js` | Gets the map of any town |
| `data/` | The 4 saved maps |
| `tests/` | The tests |
| `tools/` | Downloads and shrinks the maps: `node tools/download.mjs`, then `node tools/build.mjs`. To add a place, add it to `tools/areas.mjs` and `index.html` |
