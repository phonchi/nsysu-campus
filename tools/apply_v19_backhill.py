#!/usr/bin/env python3
"""Apply the v19 trail card and its shared search/guide anchor to current campus data."""
import argparse
import json
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / 'public' / 'data'
TRAIL = 'backhill-trail'
LOVER_WAY = 'osm-1000206349'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Check outputs without writing them.')
    args = parser.parse_args()
    card = json.loads((DATA / 'backhill-trail.json').read_text())['card']
    structure = json.loads((DATA / 'walkthrough/campus-structure.json').read_text())
    graph_path = DATA / 'walkthrough/outdoor-graph.json'
    info_path = DATA / 'campus-info.json'
    graph = json.loads(graph_path.read_text())
    info = json.loads(info_path.read_text())
    entrance = next(r['points'][0] for r in structure['context']['roads'] if r['id'] == LOVER_WAY)
    node, = [n for n in graph['nodes'] if [n['p'][0], n['p'][2]] == entrance]
    card['poi']['approach'] = node['p']
    anchor = {'node': node['id'], 'label': card['name'], 'roadNode': node['id']}
    if args.check:
        if graph['anchors'].get(TRAIL) != anchor or info['buildings'].get(TRAIL) != card:
            raise SystemExit('Trail card or trail anchor is out of date.')
    else:
        if graph['anchors'].get(TRAIL) != anchor:
            graph['anchors'][TRAIL] = anchor
            graph_path.write_text(json.dumps(graph, ensure_ascii=False, separators=(',', ':')) + '\n')
        if info['buildings'].get(TRAIL) != card:
            info['buildings'][TRAIL] = card
            info_path.write_text(json.dumps(info, ensure_ascii=False, indent=1) + '\n')
    print(f'{TRAIL} -> {node["id"]} {node["p"]}')


if __name__ == '__main__':
    main()
