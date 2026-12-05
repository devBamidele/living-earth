#!/bin/bash
# Downloads source imagery (verified URLs, Dec 2026), checks size + SHA-256
# (pinned in scripts/assets.sha256), then builds the textures into assets/.
#
#   scripts/fetch-assets.sh          # download (if needed) + build missing textures
#   scripts/fetch-assets.sh --force  # rebuild all textures
#
# Needs: curl, shasum, sips (built into macOS), python3 (for the water mask).
# Downloads ~390 MB once (12 monthly Blue Marble mosaics at 21600×10800).
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd)
SRC="$ROOT/assets/source"   # raw downloads (gitignored)
OUT="$ROOT/assets"
SUMS="$ROOT/scripts/assets.sha256"
FORCE=${1:-}
mkdir -p "$SRC"

NASA=https://assets.science.nasa.gov/content/dam/science/esd/eo
BMNG=$NASA/images/bmng/bmng-topography-bathymetry
MONTHS=(january february march april may june july august september october november december)

# name | url | expected bytes
SOURCES=(
  "night_13500.jpg|$NASA/images/imagerecords/144000/144898/BlackMarble_2016_3km.jpg|8106233"
  "clouds_2048.jpg|$NASA/content-feature/bluemarble/images/cloud_combined_2048.jpg|829367"
  "ne_10m_land.zip|https://naciscdn.org/naturalearth/10m/physical/ne_10m_land.zip|3269070"
)
DAY_SIZES=(29698041 29444113 29046602 28512194 28141361 27947458 27201049 27216225 28335770 28835957 29722340 29868040)
for i in "${!MONTHS[@]}"; do
  mm=$(printf %02d $((i + 1)))
  SOURCES+=("day_${mm}_21600.jpg|$BMNG/${MONTHS[$i]}/world.topo.bathy.2004${mm}.3x21600x10800.jpg|${DAY_SIZES[$i]}")
done

fail() { echo "fetch-assets: $*" >&2; exit 1; }

for entry in "${SOURCES[@]}"; do
  IFS='|' read -r name url size <<<"$entry"
  dest="$SRC/$name"
  if [[ ! -f "$dest" ]]; then
    echo "↓ $name"
    curl -fsSL --retry 3 -m 900 -o "$dest.part" "$url" || fail "download failed: $url"
    mv "$dest.part" "$dest"
  fi
  actual=$(stat -f%z "$dest")
  [[ "$actual" == "$size" ]] || fail "$name: size $actual, expected $size (delete $dest and retry)"
  got=$(shasum -a 256 "$dest" | cut -d' ' -f1)
  want=$(awk -v n="$name" '$2==n{print $1}' "$SUMS" 2>/dev/null || true)
  if [[ -z "$want" ]]; then
    echo "$got  $name" >>"$SUMS"; echo "  pinned new sha256 for $name"
  elif [[ "$got" != "$want" ]]; then
    fail "$name: sha256 mismatch (got $got)"
  fi
done
echo "✓ sources verified"

# --- textures -------------------------------------------------------------
resize() { # src dst width height quality
  if [[ -n "$FORCE" || ! -f "$2" ]]; then
    sips -s format jpeg -s formatOptions "$5" -z "$4" "$3" "$1" --out "$2" >/dev/null
    echo "→ $(basename "$2") $(stat -f%z "$2") bytes"
  fi
}
for i in "${!MONTHS[@]}"; do
  mm=$(printf %02d $((i + 1)))
  resize "$SRC/day_${mm}_21600.jpg" "$OUT/day_${mm}_8k.jpg" 8192 4096 88
  resize "$SRC/day_${mm}_21600.jpg" "$OUT/day_${mm}_4k.jpg" 4096 2048 88
done
resize "$SRC/night_13500.jpg" "$OUT/night_8k.jpg" 8192 4096 88
resize "$SRC/night_13500.jpg" "$OUT/night_4k.jpg" 4096 2048 88
if [[ -n "$FORCE" || ! -f "$OUT/clouds_2k.jpg" ]]; then cp "$SRC/clouds_2048.jpg" "$OUT/clouds_2k.jpg"; echo "→ clouds_2k.jpg"; fi

# --- water mask (Natural Earth land polygons → white = water) -------------
if [[ -n "$FORCE" || ! -f "$OUT/water_4k.png" ]]; then
  VENV="$ROOT/.venv"
  if [[ ! -x "$VENV/bin/python" ]]; then
    python3 -m venv "$VENV"
    "$VENV/bin/pip" install -q pyshp==2.3.1 Pillow==11.3.0
  fi
  rm -rf "$SRC/ne_land" && mkdir -p "$SRC/ne_land" && ditto -x -k "$SRC/ne_10m_land.zip" "$SRC/ne_land"
  "$VENV/bin/python" -I "$ROOT/scripts/make-water-mask.py" "$SRC/ne_land/ne_10m_land.shp" "$OUT/water_4k.png" 4096 2048
fi
# --- seasonal differences vs August (keeps seasons when zoomed into GIBS tiles) ---
if [[ -n "$FORCE" || ! -f "$OUT/season_01_4k.png" ]]; then
  VENV="$ROOT/.venv"
  [[ -x "$VENV/bin/python" ]] || python3 -m venv "$VENV"
  "$VENV/bin/pip" install -q pyshp==2.3.1 Pillow==11.3.0 numpy==2.5.5
  "$VENV/bin/python" -I "$ROOT/scripts/make-season-deltas.py" "$SRC" "$OUT"
fi
echo "assets ready."
