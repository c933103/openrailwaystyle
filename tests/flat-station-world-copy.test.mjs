import assert from 'node:assert/strict';
import test from 'node:test';
import {compileFlatFrame} from '../styles/flat-frame.mjs';
import {flatCamera} from '../styles/flat-camera.mjs';

function probe(makeContext){
  const source={c:'stationMajor',p:'stationMed',city:'place'};
  const style=(id,source,color)=>({id,type:'symbol',source,'source-layer':'stations',
    layout:{'text-field':['get','name'],'text-size':12,'text-allow-overlap':true,
      'text-offset':source==='stationMed'?['match',['get','id'],'way-8',['literal',[0,3]],['literal',[0,1.5]]]:source==='place'?[0,-2]:[0,0]},paint:{'text-color':source==='stationMed'?['match',['get','id'],'way-8','#800080','#0000ff']:color}});
  const draw=compileFlatFrame([style('station-stationMed-normal-names',source.p,'#0000ff'),
    style('station-major-3-names',source.c,'#ff0000'),style('city',source.city,'#008000')]);
  const wrap=(x,w)=>((x%w)+w)%w;
  const tileSource=(cam,z,rows,skip=()=>false)=>cam.visibleTiles(z).map(tile=>{
    const n=2**z, world=Math.floor(tile.worldX/n);
    if(skip(world))return {tile,vector:{layer:()=>[]}};
    return {tile,vector:{layer:()=>rows.flatMap(row=>{
      const x=(row.lon+180)/360*n, y=.50*n;
      if(tile.x!==wrap(Math.floor(x),n)||tile.y!==Math.floor(y))return [];
      return [{type:1,id:row.id,extent:4096,paths:[[{x:Math.floor((x%1)*4096),y:Math.floor((y%1)*4096)}]],
        properties:{id:row.id,name:row.name,...row.props}}];
    })}};
  });
  const cases=[
    {name:'seam-west',lon:-179.8,bearing:0,zoom:6.7,w:900},
    {name:'seam-east-rotated',lon:179.8,bearing:37,zoom:6.7,w:900},
    {name:'seam-west-after-pan',lon:-179.9,bearing:-59,zoom:6.1,w:900},
    {name:'multiple-worlds',lon:-180,bearing:0,zoom:.2,w:1450},
    {name:'multiple-worlds-current-copy-missing',lon:-180,bearing:0,zoom:.2,w:1450,skip:world=>world===-1},
    {name:'wrong-language',lon:-180,bearing:0,zoom:6.7,w:900,lang:'en'},
    {name:'ordinary-longitude',lon:14,bearing:24,zoom:6.7,w:900,curatedLon:13.9,providerLon:14.1},
  ];
  return cases.map(opt=>{
    const cam=flatCamera({center:[opt.lon,0],zoom:opt.zoom,bearing:opt.bearing,width:opt.w,height:420});
    const curated={id:'node-7',name:'Curated',lon:opt.curatedLon??179.9,props:{atlas_language:opt.lang??'mn',
      atlas_name:'Curated',osm_ids:'node-7;node-8'}};
    const provider={id:'node-8',name:'Provider',lon:opt.providerLon??-179.9};
    const independent={id:'way-8',name:'Provider',lon:provider.lon-.22<-180?179.88:provider.lon-.22};
    const city={id:'node-8',name:'City',lon:provider.lon};
    const feeds=new Map([[source.c,tileSource(cam,opt.zoom<1?1:3,[curated],opt.skip)],[source.p,tileSource(cam,opt.zoom<1?2:5,[provider,independent])],
      [source.city,tileSource(cam,opt.zoom<1?0:4,[city])]]);
    const {context,finish}=makeContext(opt.w,420), hits=[];
    draw(context,cam,feeds,{styleZoom:6.7,overviewLanguage:'mn',onSymbol:(group,label,rects)=>hits.push({
      id:label.feature.properties.id,layer:group.id,wrap:label.worldCopy,x:+label.px.toFixed(3),y:+label.py.toFixed(3),rects
    })});
    return {name:opt.name,counts:[hits.filter(x=>x.id==='node-7').length,hits.filter(x=>x.id==='node-8'&&x.layer!=='city').length,
      hits.filter(x=>x.id==='way-8').length,hits.filter(x=>x.layer==='city').length],hits,...finish()};
  });
}

test('a placed current-language station claims its typed aliases in the correct visible world', () => {
  const rows=probe(()=>({context:{globalAlpha:1,clearRect(){},save(){},restore(){},
    fillText(){},strokeText(){},measureText(text){return {width:text.length*6};}},finish:()=>({})}));
  const expected=[[1,0,1,1],[1,0,1,1],[1,0,1,1],[3,0,3,3],[2,1,3,3],[0,1,1,1],[1,0,1,1]];
  for(const [i,row] of rows.entries())assert.deepEqual(row.counts,expected[i],row.name);
});
