import {stageStationSearchDescriptor} from './build-station-search-packs.mjs';

// CI downloads the already-staged production HTML. Rebind its one descriptor
// to the loopback packs (or model an older unseeded shell) without mutating the
// downloaded artifact or relaxing the production writer's exact-empty gate.
export function stationSearchPreviewEntry(html, info) {
  const marker=/<meta name="atlas-station-search" content="([^"]*)">/g;
  const matches=[...html.matchAll(marker)];
  if (matches.length!==1||!/^(?:\d{1,3}:[0-9a-f]{64}:\d{1,6})?$/.test(matches[0][1]))
    throw Error('Expected one valid station search marker in fixture entry');
  const empty=html.replace(marker,'<meta name="atlas-station-search" content="">');
  return info?stageStationSearchDescriptor(empty,info):empty;
}
