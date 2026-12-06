"""Build named track sections in track-corners.json from ODbL-licensed OSM XML extracts by venue."""

from bisect import bisect_right
from collections import defaultdict
from pathlib import Path
import gzip
import json
import math
import sys
import xml.etree.ElementTree as ET


MAPS = Path(__file__).resolve().parents[1] / 'track-maps'
METRES_PER_DEGREE = 111195
EXCLUDED = {
    'brands-hatch': {'Pilgrims Drop', 'Hawthorn Hill', 'Hailwoods Hill'},
    'cota': {'COTA Short Track'},
    'donington': {'Melbourne Loop (up)', 'Melbourne Loop (down)'},
    'fuji': {'Fuji Speedway'},
    'interlagos': {'Reta Oposta', 'Subida dos Boxes', 'Quartermile', 'Arquibancadas'},
    'kyalami': {'Kyalami Grand Prix Circuit'},
    'laguna-seca': {'WeatherTech Raceway Laguna Seca'},
    'monza': {'Rettifilo di partenza'},
    'nurburgring': {'Döttinger Höhe', 'Antoniusbuche', 'Boxengasse'},
    'oulton-park': {'Hilltop', 'Warwick Bridge', 'Water Tower'},
    'paul-ricard': {'Circuit Paul Ricard', 'Ligne droite du Mistral', 'Ligne droite des stands'},
    'portimao': {'Autódromo Internacional do Algarve', 'Enter Pit Line'},
    'road-atlanta': {'Road Atlanta Racetrack'},
    'silverstone': {'Stowe Circuit', 'Stowe CircuitPit', 'Ice Hill', 'Kick Plate', 'Limestone Curves', 'Bridge', 'Priory'},
    'spa': {'Kemmel'},
    'watkins-glen': {'Watkins Glen International', 'Short Course', 'The Boot'},
    'daytona': {'Speedway', '2021 NASCAR chicane', 'Daytona Flat Track'},
    'long-beach': {'Grand Prix of Long Beach Infield Section'},
    'red-bull-ring': {'Red Bull Ring Südschleife National Circuit'},
    'barcelona': {'AZ', 'Catalunya (Cutting Half)', 'Junior track', 'Flat track', 'Cross track'},
    'bahrain': {'Grand Prix Circuit', 'Endurance Circuit', 'Inner Circuit', 'Outer Circuit', 'Paddock Layout', 'Flat Oval Layout'},
    'lusail': {'Lusail International Circuit'},
}
# Long sections with established circuit names that the corner-only filter excluded.
NAMED_SECTIONS = {
    'brands-hatch': {'Pilgrims Drop': "Pilgrims Drop", 'Hawthorn Hill': 'Hawthorn Hill',
                    'Hailwoods Hill': 'Hailwood Hill'},
    'interlagos': {'Reta Oposta': 'Reta Oposta', 'Subida dos Boxes': 'Subida dos Boxes'},
    'monza': {'Rettifilo di partenza': 'Rettifilo di Partenza'},
    'nurburgring': {'Döttinger Höhe': 'Döttinger Höhe', 'Antoniusbuche': 'Antoniusbuche'},
    'oulton-park': {'Hilltop': 'Hilltop', 'Warwick Bridge': 'Warwick Bridge', 'Water Tower': 'Water Tower'},
    'paul-ricard': {'Ligne droite du Mistral': 'Mistral Straight', 'Ligne droite des stands': 'Pit Straight'},
    'spa': {'Kemmel': 'Kemmel Straight'},
    'watkins-glen': {'The Boot': 'The Boot'},
}
LE_MANS = {
    'Courbe Dunlop': 'Dunlop Curve',
    'Chicane Dunlop': 'Dunlop Chicane',
    'Esses de la Forêt': 'Forest Esses',
    'Tertre Rouge': 'Tertre Rouge',
    'Chicane Daytona': 'Daytona Chicane',
    'Chicane Michelin': 'Michelin Chicane',
    'Virage de Mulsanne': 'Mulsanne Corner',
    "Virage d'Indianapolis": 'Indianapolis',
    "Virage d'Arnage": 'Arnage',
    'Virage Porsche': 'Porsche Curves',
    'Virage du Karting': 'Karting Esses',
    'Virage Corvette': 'Corvette Corner',
    'Chicane Maison Blanche': 'Maison Blanche',
    'Chicane Ford': 'Ford Chicanes',
    'Chicane du Raccordement': 'Ford Chicanes',
    'Virage du Raccordement': 'Motul Turn',
}
SUZUKA = {
    'S字': 'The Esses',
    '逆バンク': 'Dunlop Curve',
    'デグナー1': 'Degner 1',
    'デグナー2': 'Degner 2',
    'NIPPO コーナー': 'NIPPO Corner',
    'NISSINブレーキヘアピン': 'Hairpin',
    'スプーンカーブ': 'Spoon Curve',
    '日立オートモティブシステムズシケイン': 'Final Chicane',
    '日立Astemoシケイン': 'Final Chicane',
    '1コーナー': 'Turn 1',
    '2コーナー': 'Turn 2',
    'メインストレート': 'Main Straight',
    '西ストレート': 'West Straight',
}



# Full circuits for LMU venues that are not in the AC EVO map collection.
LMU_CIRCUITS = {
    'daytona': (5254136,),
    'interlagos': (6781071,),
    'le-mans': (2126739,),
    'portimao': (7509968,),
    'silverstone': (51160, 51162),
}
SHAPE_SAMPLES = 96


def circuit_way_ids(relation, ways):
    return [int(member.get('ref')) for member in relation.findall('member')
            if member.get('type') == 'way' and member.get('role') != 'pit_lane'
            and (way := ways.get(int(member.get('ref')))) and len(way[0]) >= 2
            and not any(word in way[1].get('name', '').lower() for word in ('pit lane', 'pit entry', 'pit exit'))]


def circuit_route(references, ways):
    # Relations sometimes include duplicate or unordered ways. Walk each available
    # piece once, reversing its nodes when it joins the previous piece by its end.
    remaining = {way_id: ways[way_id][0] for way_id in references}
    if not remaining:
        return []
    route = next(iter(remaining.values()))[:1]
    while remaining:
        joined = next(((way_id, refs if refs[0] == route[-1] else refs[::-1])
                       for way_id, refs in remaining.items() if route[-1] in (refs[0], refs[-1])), None)
        if not joined:
            return []
        way_id, refs = joined
        route.extend(refs[1:])
        del remaining[way_id]
    return route if route[0] == route[-1] else []


def corner_ranges(names, length):
    runs = []
    for index, name in enumerate(names):
        if not name:
            continue
        if runs and runs[-1][0] == name and length[index] - length[runs[-1][2]] <= 20:
            runs[-1][2] = index + 1
        else:
            runs.append([name, index, index + 1])
    return [{'name': name, 'from': round(length[start] / length[-1], 7), 'to': round(length[end] / length[-1], 7)}
            for name, start, end in runs if length[end] - length[start] >= 8]


def simplified_circuit(points, corners):
    length = distances(points)
    if not corners or length[-1] < 500 or math.dist(points[0], points[-1]) > 20:
        return None
    sample = []
    edge = 1
    for index in range(SHAPE_SAMPLES):
        target = index * length[-1] / SHAPE_SAMPLES
        while length[edge] < target or length[edge] == length[edge - 1]:
            edge += 1
        part = (target - length[edge - 1]) / (length[edge] - length[edge - 1])
        sample.append([round(a + (b - a) * part) for a, b in zip(points[edge - 1], points[edge])])
    return {'length': round(length[-1]), 'points': sample, 'corners': corners}


def relation_circuit(slug, relation, nodes, ways):
    references = circuit_way_ids(relation, ways)
    route = circuit_route(references, ways)
    if not route or any(node not in nodes for node in route):
        return None
    edge_names = {}
    for way_id in references:
        points, tags = ways[way_id]
        name = route_name(slug, tags)
        for a, b in zip(points, points[1:]):
            edge_names[a, b] = edge_names[b, a] = name
    points = [project(nodes[node], nodes[route[0]]) for node in route]
    names = [edge_names.get(edge) for edge in zip(route, route[1:])]
    return simplified_circuit(points, corner_ranges(names, distances(points)))


def curated_circuit(slug, layout, nodes, ways):
    # Entries are whole OSM ways, slices from one OSM node to another, or
    # short temporary road connections that exist only on race weekends.
    route = []
    for piece in layout['ways']:
        if isinstance(piece, int):
            part = ways[piece][0]
        elif len(piece) == 2:
            part = piece
            if math.dist((0, 0), project(nodes[part[1]], nodes[part[0]])) > 30:
                raise ValueError(f"{slug}: temporary connection exceeds 30 m")
        else:
            way, start, end = piece
            refs = ways[way][0]
            a = refs.index(start)
            z = len(refs) - 1 if refs[-1] == end else refs.index(end)
            part = refs[a:z + 1] if a < z else refs[z:a + 1][::-1]
        if route and route[-1] == part[-1]:
            part = part[::-1]
        if route and route[-1] != part[0]:
            raise ValueError(f"{slug}: disconnected route at {piece}")
        route.extend(part[bool(route):])
    if route[0] != route[-1]:
        raise ValueError(f"{slug}: layout is open")

    points = [project(nodes[node], nodes[route[0]]) for node in route]
    length = distances(points)
    origin = layout['lapOriginMetres']
    edge = bisect_right(length, origin)
    part = (origin - length[edge - 1]) / (length[edge] - length[edge - 1])
    line = [a + (b - a) * part for a, b in zip(points[edge - 1], points[edge])]
    points = [line, *points[edge:-1], *points[:edge], line]
    corners = []
    for name, first, last in layout['corners']:
        start = (first - origin) % length[-1]
        end = start + last - first
        if not 0 <= start < end <= length[-1]:
            raise ValueError(f"{slug}: invalid corner range for {name}")
        corners.append({'name': name, 'from': round(start / length[-1], 7), 'to': round(end / length[-1], 7)})
    route_edges = {edge for a, b in zip(route, route[1:]) for edge in ((a, b), (b, a))}
    section_edges = {}
    for refs, tags in ways.values():
        name = route_name(slug, tags)
        if name and (name.endswith(' Straight') or name in NAMED_SECTIONS.get(slug, {}).values()):
            for a, b in zip(refs, refs[1:]):
                if (a, b) in route_edges:
                    section_edges[a, b] = section_edges[b, a] = name
    edge_names = [section_edges.get(pair) for pair in zip(route, route[1:])]
    rotated_names = [edge_names[edge - 1], *edge_names[edge:], *edge_names[:edge]]
    corners.extend(corner_ranges(rotated_names, distances(points)))
    first = min(corners, key=lambda corner: corner['from'])
    last = max(corners, key=lambda corner: corner['to'])
    # These curated layouts have a verified timing line on the start/finish
    # straight. Approximate its ends from the nearest preceding/following turns.
    if first['from'] * length[-1] >= 8 and (1 - last['to']) * length[-1] >= 8:
        corners.extend([
            {'name': 'Start/Finish Straight', 'from': 0, 'to': first['from']},
            {'name': 'Start/Finish Straight', 'from': last['to'], 'to': 1},
        ])
    circuit = simplified_circuit(points, sorted(corners, key=lambda corner: corner['from']))
    return {**circuit, 'venue': slug, 'layout': layout['layout'], 'source': layout['source']}


def route_name(slug, tags):
    # The IMS extract also contains the oval, pit lane and older roval.
    # Use only the curated road-course loop and labels for Indianapolis.
    local = tags.get('name')
    if slug == 'indianapolis':
        return 'Hulman Straight' if local == 'IMS Road Course - Hulman Straight' and tags.get('highway') == 'raceway' else None
    if slug == 'le-mans':
        if tags.get('highway') == 'raceway' or local == "Virage d'Indianapolis":
            if local and local.casefold() in {'mulsanne straight', 'ligne droite des hunaudières', 'hunaudières'}:
                return 'Mulsanne Straight'
            return LE_MANS.get(local)
        return None
    if tags.get('highway') != 'raceway' and slug != 'bathurst':
        return None
    name = tags.get('name:en') or local
    if slug == 'suzuka' and local in SUZUKA:
        return SUZUKA[local]
    if name:
        section = NAMED_SECTIONS.get(slug, {}).get(name) or NAMED_SECTIONS.get(slug, {}).get(local)
        if section:
            return section
        excluded_words = ('pit lane', 'pit exit', 'pit entry', 'kart', 'penalty',
                          'drag strip', 'anbindung', 'nürburgring sprintstrecke', 'nürburgring nordschleife')
        if name in EXCLUDED.get(slug, set()) or any(word in name.lower() for word in excluded_words):
            return None
        if name.lower().endswith(' straight'):
            return name[:-len(' straight')] + ' Straight'
        if slug == 'bathurst':
            return {'Griffins Bend':"Griffin's Bend", 'Murrays Corner':"Murray's Corner", 'Brocks Skyline':"Brock's Skyline"}.get(name,name)
        return name
    ref = tags.get('ref', '')
    return 'Turn ' + ref if ref.isdigit() and 1 <= int(ref) <= 99 else None


def project(point, origin):
    lat, lon = point
    lat0, lon0 = origin
    return ((lon - lon0) * METRES_PER_DEGREE * math.cos(math.radians(lat0)),
            (lat - lat0) * METRES_PER_DEGREE)


def distances(points):
    total = [0.]
    for first, second in zip(points, points[1:]):
        total.append(total[-1] + math.dist(first, second))
    return total


def geo_entry(name, coordinates):
    if len(coordinates) < 2:
        return None
    lengths = distances([project(point, coordinates[0]) for point in coordinates])
    if lengths[-1] < 8:
        return None
    middle = min(range(len(lengths)), key=lambda i: abs(lengths[i] - lengths[-1] / 2))
    if middle in (0, len(coordinates) - 1):
        edge = next(i for i, value in enumerate(lengths) if value >= lengths[-1] / 2)
        part = (lengths[-1] / 2 - lengths[edge - 1]) / (lengths[edge] - lengths[edge - 1])
        centre = tuple(first + (last - first) * part for first,last in zip(coordinates[edge-1], coordinates[edge]))
    else:
        centre = coordinates[middle]
    return {'name':name, 'length':round(lengths[-1],1),
            'points':[[round(lon,7),round(lat,7)] for lat,lon in [coordinates[0],centre,coordinates[-1]]]}


def node_alignment(points, nodes, edges):
    # Geometry uses a local equirectangular projection. Recover its origin
    # from a few matching vectors and reject an alignment with weak support.
    vectors = [(b[0]-a[0],b[1]-a[1],i) for i, (a,b) in enumerate(zip(points,points[1:]))]
    samples = sorted(vectors,key=lambda value: math.hypot(*value[:2]),reverse=True)[:8]
    checks = points[::max(1,len(points)//50)]
    metre_tolerance = 2.5
    best = None
    for a,b in edges:
        lat, lon = nodes[a]
        dx,dy = project(nodes[b],nodes[a])
        for mx,my,i in samples:
            if abs(dy-my) > .015 or abs(dx-mx) > metre_tolerance:
                continue
            x,y = points[i]
            latitude = lat - y / METRES_PER_DEGREE
            longitude = lon - x / (METRES_PER_DEGREE * math.cos(math.radians(latitude)))
            origin = latitude,longitude
            bins = defaultdict(list)
            for node, pos in nodes.items():
                px,py = project(pos,origin)
                bins[math.floor(px/metre_tolerance),math.floor(py/metre_tolerance)].append((px,py,node))

            def nearest(point):
                x,y = point
                bx,by = math.floor(x/metre_tolerance),math.floor(y/metre_tolerance)
                options = [
                    (math.hypot(px-x,py-y),node)
                    for ix in range(bx-1,bx+2) for iy in range(by-1,by+2)
                    for px,py,node in bins.get((ix,iy),())
                ]
                distance,node = min(options,default=(math.inf,None))
                return node if distance <= metre_tolerance else None

            score = sum(nearest(point) is not None for point in checks)
            if best is None or score > best[0]:
                best = (score,[nearest(p) for p in points])
    return best[1] if best and best[0] >= len(checks)*.80 else None


def map_corners(geometry, nodes, ways, slug):
    edge_names = {}
    for source in geometry['source']['ways']:
        references, tags = ways.get(source['id'], ([],{}))
        name = route_name(slug,tags)
        for a,b in zip(references,references[1:]):
            if a in nodes and b in nodes:
                edge_names[a,b] = edge_names[b,a] = name
    used_nodes = {node:nodes[node] for edge in edge_names for node in edge}
    points = geometry['points']
    ids = node_alignment(points,used_nodes,edge_names)
    if not ids:
        return []
    length = distances(points)
    return corner_ranges([edge_names.get(edge) for edge in zip(ids, ids[1:])], length)


def align_curated_sections(geometry, circuit):
    """Transfer reviewed ranges only when the two mapped routes agree."""
    samples = simplified_circuit(geometry['points'], circuit['corners'])
    if not samples or abs(samples['length'] - circuit['length']) > 10:
        return []
    def centre(points):
        x, y = (sum(axis) / SHAPE_SAMPLES for axis in zip(*points))
        return [(px - x, py - y) for px, py in points]

    target = centre(samples['points'])
    source = centre(circuit['points'])
    def error(phase, direction):
        shift = math.floor(phase)
        fraction = phase - shift
        distance = 0
        for i, point in enumerate(target):
            j = (shift + direction * i) % SHAPE_SAMPLES
            a, b = source[j], source[(j + 1) % SHAPE_SAMPLES]
            projected = [x + (y - x) * fraction for x, y in zip(a, b)]
            distance += math.dist(point, projected) ** 2
        return distance / SHAPE_SAMPLES

    _, phase, direction = min((error(phase, direction), phase, direction)
                              for direction in (1, -1) for phase in range(SHAPE_SAMPLES))
    deviation, phase = min((error(phase + part / 16, direction), phase + part / 16)
                           for part in range(-15, 16))
    if deviation > 12 ** 2:
        return []
    results = []
    for section in circuit['corners']:
        start = section['from'] if direction == 1 else section['to']
        first = ((start - phase / SHAPE_SAMPLES) * direction) % 1
        last = first + section['to'] - section['from']
        for a, b in [(first, min(last, 1)), (0, max(last - 1, 0))]:
            if (b - a) * samples['length'] >= 8:
                results.append({'name': section['name'], 'from': round(a, 7), 'to': round(b, 7)})
    merged = []
    for section in sorted(results, key=lambda section: section['from']):
        if (merged and merged[-1]['name'] == section['name'] and
                section['from'] <= merged[-1]['to'] + 1e-7):
            merged[-1]['to'] = max(merged[-1]['to'], section['to'])
        else:
            merged.append(section)
    return merged


def build(extracts):
    catalogue = {'attribution':'© OpenStreetMap contributors', 'license':'ODbL-1.0',
                 'sourceUrl':'https://www.openstreetmap.org/copyright','places':[],'maps':{},'circuits':[]}
    curated_layouts = json.loads(Path(__file__).with_name('lmu-corner-layouts.json').read_text())
    for file in sorted(extracts.glob('*.osm*')):
        if file.suffix not in ('.osm','.gz'):
            continue
        slug = file.name.split('.osm',1)[0]
        geometries = list(sorted(MAPS.glob(slug+'-*.json')))
        with (gzip.open(file) if file.suffix == '.gz' else file.open('rb')) as contents:
            root = ET.parse(contents).getroot()
        nodes = {int(row.get('id')):(float(row.get('lat')),float(row.get('lon'))) for row in root.findall('node')}
        ways = {int(row.get('id')):([int(nd.get('ref')) for nd in row.findall('nd')],
                {tag.get('k'):tag.get('v') for tag in row.findall('tag')}) for row in root.findall('way')}
        curated = {layout['layout']: curated_circuit(slug, layout, nodes, ways)
                   for layout in curated_layouts.get(slug, ())}
        allowed = set()
        for path in geometries:
            geometry = json.loads(path.read_text())
            allowed.update(item['id'] for item in geometry['source']['ways'])
            corners = map_corners(geometry,nodes,ways,slug)
            fuji_variant = {'fuji-gp.json': 'WEC', 'fuji-gp-short.json': 'Classic'}.get(path.name)
            if not corners and fuji_variant in curated:
                corners = align_curated_sections(geometry, curated[fuji_variant])
            if corners:
                catalogue['maps'][path.name] = corners
                if circuit := simplified_circuit(geometry['points'], corners):
                    catalogue['circuits'].append(circuit)
        catalogue['circuits'].extend(curated.values())
        selected_relations = LMU_CIRCUITS.get(slug, ())
        for relation in root.findall('relation'):
            if int(relation.get('id')) in selected_relations:
                if circuit := relation_circuit(slug, relation, nodes, ways):
                    catalogue['circuits'].append(circuit)
        entries = []
        for identifier,(references,tags) in sorted(ways.items()):
            if allowed and identifier not in allowed:
                continue
            name = route_name(slug,tags)
            if name and len(name) <= 60 and all(node in nodes for node in references):
                entry = geo_entry(name,[nodes[node] for node in references])
                if entry:
                    entries.append(entry)
        if entries:
            lons,lats = zip(*(point for entry in entries for point in entry['points']))
            catalogue['places'].append({'bounds':[min(lons),min(lats),max(lons),max(lats)],'corners':entries})
            print(slug,len(entries))
    return catalogue


if __name__ == '__main__':
    extracts = Path(sys.argv[1])
    data = build(extracts)
    (MAPS/'track-corners.json').write_text(json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
    print(len(data['places']),'venues,',len(data['maps']),'mapped layouts and',len(data['circuits']),'GPS-matching circuit shapes')
