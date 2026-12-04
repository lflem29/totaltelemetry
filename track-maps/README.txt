Oulton Park Fosters centreline
© OpenStreetMap contributors
Open Database License (ODbL) 1.0
https://www.openstreetmap.org/copyright
https://opendatacommons.org/licenses/odbl/1-0/

The JSON contains the ordered OpenStreetMap circuit geometry used by the app.
It records the source way IDs and versions. The coordinates were projected
to local east/north metres, beginning at the tagged start/finish node.

AC EVO 0.9 layouts
index.json maps the game track and layout names to their separate geometry
files. evo-layouts.json records the 36 known layouts across 18 venues, game
lengths, and map status. Each geometry records its OpenStreetMap source ways
and versions. Maps with a start/finish node or an independently located timing
line begin at that line, so complete recordings can be aligned by distance.
Estimated timing lines record their basis in the geometry's source metadata.
Other entries are outlines only.
The Touristenfahrten entry is an open route between the estimated bridge and
gantry timing gates. Suzuka West uses the West Straight timing line.

The rendering layer accepts geometry and a position-at-time function. The
bundled centreline provider estimates that position from lap distance.
