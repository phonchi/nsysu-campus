"""Rewrite the JSON under <dist>/data without indentation (deploy step; sources in public/ stay as they are).

The runtime only hashes navmesh.bin, so compact JSON is byte-for-byte different but value-identical.
Each file is re-parsed and compared before it is replaced. Usage: python3 -B tools/minify_dist_json.py dist
"""
import json
from pathlib import Path
import sys


def main(dist: str) -> None:
    root = Path(dist) / 'data'
    if not root.is_dir() or not any(root.rglob('*.json')):
        raise SystemExit(f'no JSON found under {root}; wrong dist path?')
    before = after = count = 0
    for path in sorted(root.rglob('*.json')):
        raw = path.read_bytes()
        value = json.loads(raw)
        compact = json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()
        if json.loads(compact) != value:
            raise SystemExit(f'round trip changed {path}')
        if len(compact) < len(raw):
            path.write_bytes(compact)
            count += 1
        before += len(raw)
        after += min(len(raw), len(compact))
    print(f'minified {count} JSON files under {root}: {before:,} -> {after:,} bytes')


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'dist')
