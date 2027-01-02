import {featureFilter} from '@maplibre/maplibre-gl-style-spec';

// Read the already-loaded canonical vector tiles. Inspecting context never
// requests extra provider tiles, and wrapped display copies count only once.
export function flatSourcePoints(tiles,sourceLayers,{filter,zoom=0,includeBuffer=false}={}) {
  const compiled=filter===undefined?null:featureFilter(filter);
  if(compiled?.needGeometry)return []; // Canvas does not yet evaluate geometry-aware style filters.
  const canonical=new Set(), output=[];
  for(const {tile,vector} of tiles){
    if(!vector)continue;
    const {z,x,y}=tile,key=z+'/'+x+'/'+y;
    if(canonical.has(key))continue;
    canonical.add(key);
    const n=2**z,sourceTile=includeBuffer?{z,x,y}:null;
    for(const sourceLayer of sourceLayers)for(const feature of vector.layer(sourceLayer)){
      if(feature.type!==1||(compiled&&!compiled.filter({zoom},feature,{z,x,y})))continue;
      for(const path of feature.paths)for(const point of path){
        const u=point.x/feature.extent,v=point.y/feature.extent;
        // Station search still needs canonical points only. The nearby
        // panel resolves buffer duplicates after combining all loaded tiles.
        if(!includeBuffer&&(u<0||u>=1||v<0||v>=1))continue;
        const lng=(x+u)/n*360-180, lat=Math.atan(Math.sinh(Math.PI*(1-2*(y+v)/n)))*180/Math.PI;
        const row={id:feature.id,properties:feature.properties,sourceLayer,
          geometry:{type:'Point',coordinates:[lng,lat]}};
        if(sourceTile)row.tile=sourceTile;
        output.push(row);
      }
    }
  }
  return output;
}
