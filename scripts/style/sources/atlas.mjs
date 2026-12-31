import {OVERVIEW_ZOOM, DETAIL_ZOOM, TRAM_ZOOM} from '../../crossing-data.mjs';
import {SIGNAL_OVERVIEW_ZOOM, SIGNAL_ZOOM} from '../../signals-data.mjs';
import {HERITAGE_MIN_ZOOM, HERITAGE_MAX_ZOOM, HERITAGE_DETAIL_ZOOM} from '../../heritage-data.mjs';
import {CONVEYING_ZOOM, AERIALWAY_ZOOM} from '../../conveying-data.mjs';

const ATTRIBUTION = '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors, ODbL</a>';
const snapshot = (protocol, minzoom, maxzoom, extra = {}) => ({
  type:'vector', tiles:[`${protocol}://{z}/{x}/{y}`], minzoom, maxzoom, ...extra, attribution:ATTRIBUTION,
});

export function atlasSources(majorStationData) {
  return {
    railReference: snapshot('mainlinetiles', 0, 6, {promoteId:'id'}),
    energyNetworkOverview: {type:'vector',tiles:['energynetwork://overview/{z}/{x}/{y}'],minzoom:5,maxzoom:7,attribution:ATTRIBUTION},
    energyNetworkContext: {type:'vector',tiles:['energynetwork://context/{z}/{x}/{y}'],minzoom:8,maxzoom:11,attribution:ATTRIBUTION},
    energyNetworkEquipment: {type:'vector',tiles:['energynetwork://equipment/{z}/{x}/{y}'],minzoom:20,maxzoom:20,attribution:ATTRIBUTION},
    energyNetworkDetail: {type:'vector',tiles:['energynetwork://detail/{z}/{x}/{y}'],minzoom:12,maxzoom:14,attribution:ATTRIBUTION},
    electricMethods: {type:'geojson',data:{type:'FeatureCollection',features:[]},attribution:ATTRIBUTION},
    electricSignals: {type:'geojson',data:{type:'FeatureCollection',features:[]},attribution:ATTRIBUTION},
    electricFacilities: {type:'geojson',data:{type:'FeatureCollection',features:[]},attribution:'<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>'},
    axleBranch: snapshot('axlebranch', 4, 9),
    // Kept inline for existing installed workers. The application defers
    // this GeoJSON source until the overview needs it.
    stationMajor: {type:'geojson', data:structuredClone(majorStationData),
      attribution:'<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a> · <a href="https://www.wikidata.org/">Wikidata, CC0</a>'},
    platformLengths: {type:'geojson', data:{type:'FeatureCollection', features:[]}},
    platformNumbers: {type:'geojson', data:{type:'FeatureCollection', features:[]}},
    railwaySignalSupplementOverview: snapshot('signaltiles', SIGNAL_OVERVIEW_ZOOM, SIGNAL_OVERVIEW_ZOOM, {promoteId:'id'}),
    railwaySignalSupplement: snapshot('signaltiles', SIGNAL_ZOOM, SIGNAL_ZOOM, {promoteId:'id'}),
    inactiveRegional: snapshot('railtiles', 0, 10, {promoteId:'osm_id'}),
    crossingsOverview: snapshot('crossingtiles', OVERVIEW_ZOOM, OVERVIEW_ZOOM),
    crossingsDetail: snapshot('crossingtiles', DETAIL_ZOOM, DETAIL_ZOOM),
    tramCrossings: snapshot('crossingtiles', TRAM_ZOOM, TRAM_ZOOM),
    // The provider's low-zoom mainline data omits these operating branches.
    branchLines: snapshot('branchtiles', 4, 9),
    serviceRoutes: {...snapshot('servicetiles', 7, 12), attribution:ATTRIBUTION+' · <a href="frequency-credits.html">Frequency sources</a>'},
    streetRunning: snapshot('streettiles', 12, 12),
    // Every escalator, moving walkway and elevator way (conveying.yml).
    conveying: snapshot('conveyingtiles', CONVEYING_ZOOM, CONVEYING_ZOOM),
    aerialways: snapshot('aerialwaytiles', AERIALWAY_ZOOM, AERIALWAY_ZOOM),
    // Historic areas the basemap's park layer does not hold (heritage-data.mjs).
    heritageAreas: snapshot('heritagetiles', HERITAGE_MIN_ZOOM, HERITAGE_MAX_ZOOM),
    heritageDetail: snapshot('heritagetiles', HERITAGE_DETAIL_ZOOM, HERITAGE_DETAIL_ZOOM),
  };
}
