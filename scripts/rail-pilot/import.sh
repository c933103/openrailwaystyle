#!/bin/sh
# Use a fresh build-owned database on an internal Docker network. No host ports.
set -eu
network=$1
db=$2
working_copy=$3
import_job=$4
docker create --name "$import_job" --network "$network" -e PGHOST="$db" -e PGUSER=postgres \
  -e OSM2PGSQL_NUMPROC=2 --entrypoint sh atlas587-import -ec 'mkdir -p /data; mv /input.osm.pbf /data/data.osm.pbf; exec /openrailwaymap/docker-startup.sh import' >/dev/null
docker cp "$working_copy" "$import_job":/input.osm.pbf
docker start -a "$import_job"
test "$(docker inspect -f '{{.State.ExitCode}}' "$import_job")" -eq 0
