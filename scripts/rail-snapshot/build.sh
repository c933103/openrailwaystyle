#!/usr/bin/env bash
# Build from the verified working copy, in an isolated PostGIS database.
set -euo pipefail
importer=8f4ef2057c175ad6d74e876d5b642036e31a19f3
work=$(mktemp -d)
name="atlas-rail-${GITHUB_RUN_ID:-local}-$$"
db="$name-db"
net="$name-net"
job="$name-import"
cleanup() {
  docker rm -fv "$job" "$db" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

git init -q "$work/source"
git -C "$work/source" fetch -q --depth=1 https://github.com/hiddewie/OpenRailwayMap-vector.git "$importer"
git -C "$work/source" checkout -q --detach FETCH_HEAD
test "$(git -C "$work/source" rev-parse HEAD)" = "$importer"
# Pin the database image and the generator dependency in the upstream builds.
sed -e 's|postgis:19rc1-3.7-alpine|postgis@sha256:d1c3e906a3cd913fdcd1936203b6d548b8e57156c1d8a118bed44d41b5f19057|' \
    -e 's/^COPY /COPY --chmod=755 /' "$work/source/db/Dockerfile" > "$work/db"
sed 's/^RUN npm install yaml$/RUN npm install --ignore-scripts yaml@2.8.2/' \
    "$work/source/import/Dockerfile" > "$work/import"
docker build --tag "$db" --file "$work/db" "$work/source/db"
docker build --tag "$job" --file "$work/import" "$work/source"
osmium tags-filter assembled.osm.pbf -e "$work/source/import/osmium-tags-filter" -o "$work/rail.osm.pbf"
osmium check-refs "$work/rail.osm.pbf"
# The Action owns this intermediate file. Keep a developer's input intact.
if [[ ${GITHUB_ACTIONS:-} == true ]]; then rm assembled.osm.pbf; fi
docker network create --internal "$net"
docker run -d --name "$db" --network "$net" --shm-size=512m \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e PGDATA=/data/postgresql -e POSTGRES_DB=gis \
  -e PG_MAINTENANCE_WORK_MEM=384MB -e PG_WORK_MEM=40MB "$db" \
  postgres -c jit=off -c max_wal_size=1GB -c checkpoint_timeout=20min \
  -c max_parallel_workers_per_gather=1 -c random_page_cost=1.1
for _ in {1..120}; do
  if [[ $(docker inspect -f '{{.State.Health.Status}}' "$db") == healthy ]]; then break; fi
  sleep 1
done
test "$(docker inspect -f '{{.State.Health.Status}}' "$db")" = healthy
docker create --name "$job" --network "$net" -e PGHOST="$db" -e PGUSER=postgres \
  -e OSM2PGSQL_NUMPROC=2 --entrypoint sh "$job" -ec '
    mkdir -p /data/filtered
    ln /input.osm.pbf /data/data.osm.pbf
    ln /input.osm.pbf /data/filtered/data.osm.pbf
    exec /openrailwaymap/docker-startup.sh import'
docker cp "$work/rail.osm.pbf" "$job":/input.osm.pbf
docker start -a "$job"
test "$(docker inspect -f '{{.State.ExitCode}}' "$job")" = 0
python3 -B scripts/rail-snapshot/export.py "$db" assembled.osm.pbf.json "$work/rail.sqlite"
docker rm -fv "$job" "$db"
python3 -B scripts/rail-snapshot/pack.py "$work/rail.sqlite" assembled.osm.pbf.json rail-snapshot
jq --arg importer "$importer" --arg railSha "$(sha256sum "$work/rail.osm.pbf" | cut -d' ' -f1)" \
   --arg builder "$(git rev-parse HEAD)" '. + {importer:$importer,railSha:$railSha,builder:$builder}' \
   rail-input.json > rail-snapshot/provenance.json
