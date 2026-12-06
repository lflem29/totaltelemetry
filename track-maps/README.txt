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

Track sections
The catalogue includes named corners, straights and other mapped sections.
track-corners.json is derived from OpenStreetMap raceway names and way
geometry under the same ODbL 1.0 licence. AC EVO ranges use the matching
bundled layout centreline. LMU ranges are matched to the loaded lap's GPS
trace by circuit shape or location. Segment boundaries are approximate. Sections spanning the timing line can appear in two parts. The Le Mans names follow the ACO's
turn-by-turn guide where the mapped names differ:
https://www.24h-lemans.com/en/news/explore-the-24-hours-of-le-mans-circuit-turn-by-turn-60679

Use scripts/build-track-corners.py with the per-venue OSM XML extracts to
regenerate the catalogue. scripts/lmu-corner-layouts.json lists the ordered
OSM ways and approximate metre ranges reviewed against the linked circuit
guides for Bahrain, Barcelona, Fuji, Indianapolis, Long Beach and Lusail.

AC EVO sector timing
Road Atlanta GP includes approximate timing-loop positions at 1,580.0 m
and 3,062.7 m along the supplied 4,087.7 m reference lap. AC EVO's actual
gate positions have not been verified against these distances. The app
can also derive split positions on any layout when an exactly matched
game result supplies all three sector times for the recorded lap.
