// The polar caps on the globe: a MapLibre custom layer drawing the data
// prepared for the two circles beyond 85.05° (scripts/build-polar.mjs), in
// the style's own colours, where Web Mercator tiles stop. Geometry is given
// to MapLibre's globe shader as Web Mercator coordinates, which beyond the
// tiles' edge are simply below 0 (north) or above 1 (south); the shader
// turns them into points on the sphere like any other.
import earcut from 'earcut';
import {DEPTH_COLOURS} from './bathymetry.mjs';
import {globeGroundZoom} from './globe-drag.mjs';
import {cssRgba, polarStylePaint} from './polar-paint.mjs';
import {CAP_RADIUS, MERCATOR_LIMIT, POLAR_DETAIL_ZOOM, POLAR_DEPTH_FORMAT, POLAR_DEPTH_MAX_SIDE, polarBandFor, polarSatelliteScale, polarContourLabel, decodeLine, detailOutlineLines, fromPolar, toPolar} from './polar.mjs';

// Style colours (world.style.json): land background, water, ice shelf
// (hsl(47, 26%, 88%) at 0.8), runways, contours; and the caps under
// satellite imagery.
const COLOURS = { land: '#f2f1e9', water: '#bfd8e0', iceShelf: '#e8e5d8', runway: '#ffffff', contourLand: '#927b5a', contourSeabed: '#467d9a'};
const CARTO_COLOURS = {...COLOURS,land:'#f2efe9',water:'#aad3df',iceShelf:'#ddecec', building:'#d9d0c9',apron:'#e9dce5',road:'#ffffff',path:'#b29b7d',waterway:'#aad3df',taxiway:'#bbc0c4'};
const rgba = (css, alpha = 1) => cssRgba(css, alpha) || [0, 0, 0, 0];
// Opacity by zoom, as the style's contour layers: [zoom, opacity] stops.
const ramp = (stops, zoom) => {
  if (zoom <= stops[0][0]) return stops[0][1];
  for (let k = 1; k < stops.length; k++) if (zoom <= stops[k][0]) {
    const [z0, a0] = stops[k - 1], [z1, a1] = stops[k];
    return a0 + (a1 - a0) * (zoom - z0) / (z1 - z0);
  }
  return stops.at(-1)[1];
};
const MIN_ZOOM = {land: 7, seabed: 5, runway: 10, places: 8};
// The style's relief (terrain-relief, a hillshade layer).
const RELIEF = {exaggeration: 0.3, shadow: '#667365', highlight: '#ffffff', accent: '#738978', direction: 315};
const OPACITY = {land: [[7, 0.45], [12, 0.65]], seabed: [[5, 0.4], [12, 0.65]]};

// Web Mercator coordinates (0–1) of a polar point; the pole itself is kept
// a hair away, where Mercator is finite.
function mercator(cap, point) {
  const [lng, lat] = fromPolar(cap, point), φ = Math.max(-89.9999, Math.min(89.9999, lat)) * Math.PI / 180;
  return [(lng + 180) / 360, 0.5 - Math.log(Math.tan(Math.PI / 4 + φ / 2)) / (2 * Math.PI)];
}
// A disc over the cap in rings and spokes, fine enough that its triangles
// follow the sphere.
// Each corner carries its Web Mercator position and, for the relief, its
// polar one.
function discMesh(cap) {
  const rings = 24, spokes = 144, positions = [], polar = [], indices = [];
  positions.push(...mercator(cap, [0, 0])); polar.push(0, 0);
  for (let r = 1; r <= rings; r++) for (let s = 0; s < spokes; s++) {
    const radius = CAP_RADIUS * r / rings, a = s / spokes * 2 * Math.PI, p = [radius * Math.cos(a), radius * Math.sin(a)];
    positions.push(...mercator(cap, p)); polar.push(...p);
  }
  const at = (r, s) => r === 0 ? 0 : 1 + (r - 1) * spokes + (s % spokes);
  for (let r = 0; r < rings; r++) for (let s = 0; s < spokes; s++) {
    if (r === 0) indices.push(0, at(1, s), at(1, s + 1));
    else indices.push(at(r, s), at(r + 1, s), at(r + 1, s + 1), at(r, s), at(r + 1, s + 1), at(r, s + 1));
  }
  return {positions, polar, indices};
}
// Polygons (rings of polar points) as triangles, split in the polar plane.
function fillMesh(cap, polygons) {
  const positions = [], indices = [];
  for (const rings of polygons) {
    const flat = [], holes = [];
    for (const ring of rings) { if (flat.length) holes.push(flat.length / 2); for (const p of ring) flat.push(...p); }
    const base = positions.length / 2;
    for (const i of earcut(flat, holes)) indices.push(base + i);
    for (let k = 0; k < flat.length; k += 2) positions.push(...mercator(cap, [flat[k], flat[k + 1]]));
  }
  return {positions, indices};
}
// Lines as quads, widened on screen by the shader: each corner carries its
// end, the other end and a side (±1).
function lineMesh(cap, lines) {
  const data = [], indices = [];
  for (const line of lines) {
    const points = line.map(p => mercator(cap, p));
    for (let k = 1; k < points.length; k++) {
      const a = points[k - 1], b = points[k], base = data.length / 5;
      data.push(...a, ...b, 1, ...a, ...b, -1, ...b, ...a, -1, ...b, ...a, 1);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  return {data, indices};
}

// GPU sin/cos are not guaranteed to return a unit-length pair. Captured
// SwiftShader vertices at 85.05 S had radius 0.999847 (about 975 m below
// the sphere), moving the cap edge past the camera centre at 82 degrees.
// Restore the unit sphere before MapLibre applies its projection/clipping.
// Preserve its exact Mercator transition and the flat shader variant.
const POLAR_PROJECTION = `
vec4 polarProjectTile(vec2 position) {
#ifdef GLOBE
  return interpolateProjection(position, normalize(projectToSphere(position)), 0.0);
#else
  return projectTile(position);
#endif
}`;

const FILL_VERTEX = `in vec2 a_pos; void main() { gl_Position = polarProjectTile(a_pos); }`;
// Lines are drawn at least a pixel wide (thinner ones fainter), with half
// a pixel more on each side over which they fade out, as MapLibre's do.
const LINE_VERTEX = `in vec2 a_pos; in vec2 a_other; in float a_side; uniform vec2 u_viewport; uniform float u_width; out float v_across;
void main() {
  vec4 p = polarProjectTile(a_pos), q = polarProjectTile(a_other);
  vec2 d = (q.xy / q.w - p.xy / p.w) * u_viewport;
  vec2 n = length(d) > 0.0 ? normalize(vec2(-d.y, d.x)) : vec2(0.0);
  float outset = max(u_width, 1.0) / 2.0 + 0.5;
  v_across = a_side * outset;
  gl_Position = p + vec4(n * a_side * 2.0 * outset / u_viewport * p.w, 0.0, 0.0);
}`;
const LINE_FRAGMENT = `precision highp float; uniform vec4 u_color; uniform float u_width; in float v_across; out vec4 fragColor;
void main() {
  float a = u_color.a * clamp(max(u_width, 1.0) / 2.0 + 0.5 - abs(v_across), 0.0, 1.0) * min(u_width, 1.0);
  fragColor = vec4(u_color.rgb * a, a);
}`;
// MapLibre's hillshade (hillshade_prepare and hillshade shaders) from
// the slopes prepared on the polar grid: the slope is taken to the local
// east and south, scaled as MapLibre scales its elevation tiles at the zoom
// it would use at the cap's edge (u_zoom), and shaded alike, so the relief
// carries on across 85.05°.
const RELIEF_VERTEX = `in vec2 a_pos; in vec2 a_polar; out vec2 v_polar; void main() { v_polar = a_polar; gl_Position = polarProjectTile(a_pos); }`;
const RELIEF_FRAGMENT = `precision highp float; in vec2 v_polar; out vec4 fragColor;
uniform sampler2D u_image; uniform vec3 u_grid; uniform float u_south; uniform float u_zoom; uniform float u_edge; uniform vec2 u_light;
uniform vec4 u_shadow; uniform vec4 u_highlight; uniform vec4 u_accent; uniform float u_opacity;
#define PI 3.141592653589793
void main() {
  vec2 t = ((v_polar - u_grid.x) / u_grid.y + 0.5) / u_grid.z;
  vec2 c = texture(u_image, t).rg * 255.0 - 128.0;
  vec2 g = sign(c) * (c / 127.0) * (c / 127.0);
  float r = length(v_polar);
  vec2 away = r > 0.0 ? v_polar / r : vec2(0.0, 1.0);
  vec2 north = u_south > 0.5 ? away : -away, east = vec2(north.y, -north.x);
  vec2 slope = vec2(dot(g, east), -dot(g, north));
  float factor = u_zoom < 2.0 ? 0.4 : u_zoom < 4.5 ? 0.35 : 0.3;
  float exaggeration = u_zoom < 15.0 ? (u_zoom - 15.0) * factor : 0.0;
  vec2 deriv = clamp(slope * u_edge / (2.0 * pow(2.0, exaggeration)), -1.0, 1.0);
  float steep = atan(1.25 * length(deriv) / u_edge);
  float aspect = deriv.x != 0.0 ? atan(deriv.y, -deriv.x) : PI / 2.0 * (deriv.y > 0.0 ? 1.0 : -1.0);
  float intensity = u_light.x, azimuth = u_light.y + PI, base = 1.875 - intensity * 1.75, maxValue = 0.5 * PI;
  float scaled = intensity != 0.5 ? ((pow(base, steep) - 1.0) / (pow(base, maxValue) - 1.0)) * maxValue : steep;
  vec4 accent = (1.0 - cos(scaled)) * u_accent * clamp(intensity * 2.0, 0.0, 1.0);
  float shade = abs(mod((aspect + azimuth) / PI + 0.5, 2.0) - 1.0);
  vec4 shadeColor = mix(u_shadow, u_highlight, shade) * sin(scaled) * clamp(intensity * 2.0, 0.0, 1.0);
  fragColor = (accent * (1.0 - shadeColor.a) + shadeColor) * u_opacity;
}`;
// Same metres and colour stops as ordinary atlas-depth raster tiles. The
// texture contains depth high/low bytes and an independent validity byte;
// texelFetch avoids interpolating the integer bytes before decoding them.
const DEPTH_LEVELS = new Float32Array(DEPTH_COLOURS.map(([depth]) => depth));
const SATELLITE_DEPTH_LEVELS = new Float32Array([0,200,1500,4500,6000,8000,11000]);
const SATELLITE_DEPTH_RGB = new Float32Array(['#194a7a','#194a7a','#0d2d52','#05162b','#05162b','#05162b','#05162b'].flatMap(hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255)));
const DEPTH_RGB = new Float32Array(DEPTH_COLOURS.flatMap(([,hex]) => [1,3,5].map(i => parseInt(hex.slice(i,i+2),16)/255)));
const DEPTH_FRAGMENT = `precision highp float;
in vec2 v_polar; out vec4 fragColor;
uniform sampler2D u_image; uniform vec3 u_grid; uniform float u_opacity;
uniform float u_depth_stops[${DEPTH_COLOURS.length}]; uniform vec3 u_depth_colours[${DEPTH_COLOURS.length}];
float metres(vec3 encoded) {
  return floor(encoded.r * 255.0 + 0.5) * 256.0 + floor(encoded.g * 255.0 + 0.5);
}
void main() {
  vec2 p = (v_polar - vec2(u_grid.x)) / u_grid.y;
  vec2 f = clamp(fract(p), 0.0, 1.0);
  ivec2 first = clamp(ivec2(floor(p)), ivec2(0), ivec2(int(u_grid.z)-1));
  ivec2 last = min(first + ivec2(1), ivec2(int(u_grid.z)-1));
  vec3 a = texelFetch(u_image, first, 0).rgb;
  vec3 b = texelFetch(u_image, ivec2(last.x, first.y), 0).rgb;
  vec3 c = texelFetch(u_image, ivec2(first.x, last.y), 0).rgb;
  vec3 d = texelFetch(u_image, last, 0).rgb;
  vec4 weights = vec4((1.0-f.x)*(1.0-f.y), f.x*(1.0-f.y), (1.0-f.x)*f.y, f.x*f.y);
  weights *= vec4(a.b > 0.5 ? 1.0 : 0.0, b.b > 0.5 ? 1.0 : 0.0,
                  c.b > 0.5 ? 1.0 : 0.0, d.b > 0.5 ? 1.0 : 0.0);
  float coverage = dot(weights, vec4(1.0));
  if (coverage <= 0.0) { fragColor = vec4(0.0); return; }
  float depth = dot(weights, vec4(metres(a), metres(b), metres(c), metres(d))) / coverage;
  vec3 colour = u_depth_colours[${DEPTH_COLOURS.length-1}];
  for (int i = 1; i < ${DEPTH_COLOURS.length}; i++) {
    if (depth <= u_depth_stops[i]) {
      float t = clamp((depth - u_depth_stops[i-1]) /
        (u_depth_stops[i] - u_depth_stops[i-1]), 0.0, 1.0);
      colour = mix(u_depth_colours[i-1], u_depth_colours[i], t);
      break;
    }
  }
  float alpha = coverage * u_opacity;
  fragColor = vec4(colour * alpha, alpha);
}`;
// Project the existing azimuthal-equidistant cap grid into the WGS84
// stereographic image. Latitude conversion is per fragment, including the pole.
const SATELLITE_FRAGMENT = `precision highp float;
in vec2 v_polar; out vec4 fragColor;
uniform sampler2D u_image; uniform vec3 u_grid; uniform float u_south; uniform float u_opacity;
void main() {
  float r=length(v_polar), phi=1.5707963267948966-r/6371.0088;
  float e=0.08181919084262149, s=sin(phi);
  float t=tan(0.7853981633974483-phi/2.0)/pow((1.0-e*s)/(1.0+e*s),e/2.0);
  vec2 direction=r>0.0?v_polar/r:vec2(0.0);
  if(u_south<0.5)direction=vec2(direction.x-direction.y,direction.x+direction.y)*0.7071067811865476;
  vec2 projected=direction*t*u_grid.x/u_grid.y;
  vec2 uv=vec2(0.5+projected.x*0.5,0.5-projected.y*0.5);
  fragColor=vec4(texture(u_image,uv).rgb*u_opacity,u_opacity);
}`;
const FRAGMENT = `precision mediump float; uniform vec4 u_color; out vec4 fragColor; void main() { fragColor = vec4(u_color.rgb * u_color.a, u_color.a); }`;

// Split a detail tile's roads/paths by their recorded transportation class.
export function transportationGroups(data) {
  const groups = [], byKey = new Map();
  for (const kind of ['roads', 'paths']) {
    const lines = data[kind] || [], types = data[kind === 'roads' ? 'roadTypes' : 'pathTypes'];
    const classified = Array.isArray(types) && types.length === lines.length && Array.isArray(data.lineTypes);
    lines.forEach((line, i) => {
      const type = classified ? data.lineTypes[types[i]] : undefined;
      const text = key => typeof type?.[key] === 'string' ? type[key] : '';
      // An absent brunnel is null, as MapLibre's ['get', 'brunnel'] reads it.
      const properties = {class: text('class'), subclass: text('subclass'), brunnel: text('brunnel') || null};
      const key = JSON.stringify([kind, properties.class, properties.subclass, properties.brunnel]);
      if (!byKey.has(key)) { const group = {kind, ...properties, lines: []}; byKey.set(key, group); groups.push(group); }
      byKey.get(key).lines.push(line);
    });
  }
  return groups;
}

// data: where the prepared files are; units(): 'metric' or 'imperial';
// relief(): whether relief and contours are shown; places(features):
// called with the named places in view, for labels; imagery(): whether the
// background is satellite imagery. Existing polar terrain supplies a shaded
// cartographic fallback until a photographed cap is available.
function polarHttpError(name,response) {
  const error = new Error(`${name}: HTTP ${response.status}`);
  error.status = response.status;
  const retryAfter=response.headers?.get('Retry-After');
  if (retryAfter) {
    const delay=/^[0-9]+$/.test(retryAfter)?Number(retryAfter)*1000:Date.parse(retryAfter)-Date.now();
    if (Number.isFinite(delay) && delay>0) error.retryDelay=delay;
  }
  return error;
}

function recordPolarFailure(work,error) {
  work.attempts++;
  // A fixed asset with invalid bytes is different from an interrupted fetch.
  // Respect the server deadline and bound requests per asset and generation.
  const transient = error?.polarNetwork || error?.status===408 ||
    error?.status===425 || error?.status===429 || error?.status>=500;
  work.exhausted = !transient || work.attempts>=4;
  if (!work.exhausted) {
    work.notBefore=performance.now()+Math.max(1000*2**(work.attempts-1),error.retryDelay??0);
  }
}
export class PolarLayer {
  constructor({data, units, maxTileBytes=32*1024*1024, maxTiles=64, relief = () => true, places = () => {}, imagery = () => false, palette = () => 'map', overlayVisibility}) {
    Object.assign(this, {id: 'polar-caps', type: 'custom', renderingMode: '2d', data, units, relief, places, imagery, palette, overlayVisibility});
    this.maxTileBytes=maxTileBytes;this.maxTiles=maxTiles;this.visibleKeys=new Set();this.generation=0;
    this.programs = new Map(); this.caps = {north: {}, south: {}}; this.tiles = new Map();
  }
  onAdd(map, gl) { this.map = map; this.gl = gl; this.generation++;this.pending=new AbortController(); }
  onRemove() {
    this.syncBaseDemand(null);
    this.preparedVisibility = undefined;
    this.generation++;this.pending?.abort();
    for (const tile of this.tiles.values()) { tile.controller?.abort(); this.freeMesh(tile); }
    for (const cap of Object.values(this.caps)) {
      for (const mesh of Object.values(cap)) if (mesh?.buffers) this.freeMesh(mesh);
      if (cap.relief) this.gl.deleteTexture(cap.relief);
      if (cap.depth) this.gl.deleteTexture(cap.depth);
      if (cap.satellite) this.gl.deleteTexture(cap.satellite);
    }
    for(const {program} of this.programs.values())this.gl.deleteProgram(program);
    this.tiles.clear(); this.caps = {north: {}, south: {}}; this.programs.clear();
  }
  program(kind, shaderData) {
    const key = `${kind}:${shaderData.variantName}`;
    if (this.programs.has(key)) return this.programs.get(key);
    const gl = this.gl, compile = (type, source) => {
      const shader = gl.createShader(type); gl.shaderSource(shader, source); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)){const error=gl.getShaderInfoLog(shader);gl.deleteShader(shader);throw new Error(error);}
      return shader;
    };
    const program = gl.createProgram(), vertex = {line: LINE_VERTEX, fill: FILL_VERTEX, relief: RELIEF_VERTEX, depth: RELIEF_VERTEX, satellite: RELIEF_VERTEX}[kind];
    let vertexShader,fragmentShader;
    try {
      vertexShader=compile(gl.VERTEX_SHADER, `#version 300 es\n${shaderData.vertexShaderPrelude}\n${shaderData.define}\n${POLAR_PROJECTION}\n${vertex}`);
      fragmentShader=compile(gl.FRAGMENT_SHADER, `#version 300 es\n${{line: LINE_FRAGMENT, relief: RELIEF_FRAGMENT, depth: DEPTH_FRAGMENT, satellite: SATELLITE_FRAGMENT}[kind] || FRAGMENT}`);
      gl.attachShader(program,vertexShader);gl.attachShader(program,fragmentShader);gl.linkProgram(program);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(program));
    }catch(error){gl.deleteProgram(program);throw error;}
    finally{if(vertexShader)gl.deleteShader(vertexShader);if(fragmentShader)gl.deleteShader(fragmentShader);}
    const uniforms = {};
    for (const name of ['u_projection_matrix', 'u_projection_fallback_matrix', 'u_projection_tile_mercator_coords', 'u_projection_clipping_plane', 'u_projection_transition', 'u_color', 'u_viewport', 'u_width',
      'u_image', 'u_grid', 'u_south', 'u_zoom', 'u_edge', 'u_light', 'u_shadow', 'u_highlight', 'u_accent', 'u_opacity', 'u_depth_stops[0]', 'u_depth_colours[0]'])
      uniforms[name] = gl.getUniformLocation(program, name);
    const entry = {program, uniforms, attributes: Object.fromEntries(['pos', 'other', 'side', 'polar'].map(a => [a, gl.getAttribLocation(program, `a_${a}`)]))};
    this.programs.set(key, entry);
    return entry;
  }
  upload(mesh, kind) {
    const gl = this.gl, vertices = gl.createBuffer(), indices = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    const data = kind === 'line' ? mesh.data : kind === 'relief' ? mesh.positions.flatMap((v, i) => i % 2 ? [v, mesh.polar[i - 1], mesh.polar[i]] : [v]) : mesh.positions;
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(mesh.indices), gl.STATIC_DRAW);
    return {kind,bytes:(data.length+mesh.indices.length)*4, buffers: [vertices, indices], count: mesh.indices.length};
  }
  freeMesh(mesh) { for (const b of mesh.buffers || []) this.gl.deleteBuffer(b); for (const m of mesh.parts || []) this.freeMesh(m); }
  // Draw a mesh; set(gl, uniforms) sets the uniforms of its kind.
  draw(mesh, shaderData, projection, set) {
    if (!mesh?.count) return;
    const gl = this.gl, {program, uniforms, attributes} = this.program(mesh.kind, shaderData);
    gl.useProgram(program);
    set(gl, uniforms);
    gl.uniformMatrix4fv(uniforms.u_projection_matrix, false, projection.mainMatrix);
    gl.uniformMatrix4fv(uniforms.u_projection_fallback_matrix, false, projection.fallbackMatrix);
    gl.uniform4f(uniforms.u_projection_tile_mercator_coords, ...projection.tileMercatorCoords);
    gl.uniform4f(uniforms.u_projection_clipping_plane, ...projection.clippingPlane);
    gl.uniform1f(uniforms.u_projection_transition, projection.projectionTransition);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffers[0]);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.buffers[1]);
    if (mesh.kind === 'line') {
      gl.enableVertexAttribArray(attributes.pos); gl.vertexAttribPointer(attributes.pos, 2, gl.FLOAT, false, 20, 0);
      gl.enableVertexAttribArray(attributes.other); gl.vertexAttribPointer(attributes.other, 2, gl.FLOAT, false, 20, 8);
      gl.enableVertexAttribArray(attributes.side); gl.vertexAttribPointer(attributes.side, 1, gl.FLOAT, false, 20, 16);
    } else if (mesh.kind === 'relief' || mesh.kind === 'depth' || mesh.kind === 'satellite') {
      gl.enableVertexAttribArray(attributes.pos); gl.vertexAttribPointer(attributes.pos, 2, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(attributes.polar); gl.vertexAttribPointer(attributes.polar, 2, gl.FLOAT, false, 16, 8);
    } else {
      gl.enableVertexAttribArray(attributes.pos); gl.vertexAttribPointer(attributes.pos, 2, gl.FLOAT, false, 8, 0);
    }
    gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_INT, mesh.offset || 0);
    for (const a of Object.values(attributes)) if (a >= 0) gl.disableVertexAttribArray(a);
  }
  fill(mesh, shaderData, projection, color) { this.draw(mesh, shaderData, projection, (gl, u) => gl.uniform4f(u.u_color, ...color)); }
  line(mesh, shaderData, projection, color, width) {
    this.draw(mesh, shaderData, projection, (gl, u) => {
      gl.uniform4f(u.u_color, ...color);
      gl.uniform2f(u.u_viewport, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.uniform1f(u.u_width, width * this.map.getPixelRatio());
    });
  }
  async fetchAsset(name,signal,body) {
    try {
      const response=await fetch(new URL(name,this.data),{signal});
      if (!response.ok) throw polarHttpError(name,response);
      // fetch resolves on headers; stream transport can still fail at read.
      // Keep parsing SyntaxError, bitmap decoding and asset application separate.
      return await response[body]();
    } catch(error) {
      if (error instanceof TypeError && !signal?.aborted) {
        throw Object.assign(new Error(error.message,{cause:error}),{polarNetwork:true});
      }
      throw error;
    }
  }
  async image(name, {nearest=false, expectedSize, signal=this.pending?.signal}={}) {
    const generation=this.generation;
    const blob=await this.fetchAsset(name,signal,'blob');
    if (expectedSize && blob.size > 8*1024*1024) throw new Error('Polar depth asset exceeds 8 MiB');
    const bitmap = await createImageBitmap(blob, {premultiplyAlpha: 'none', colorSpaceConversion: 'none'});
    if (generation!==this.generation || signal?.aborted) {bitmap.close?.();return null;}
    if (expectedSize && (bitmap.width!==expectedSize || bitmap.height!==expectedSize)) {
      bitmap.close?.();throw new Error('Polar depth image dimensions disagree with index');
    }
    const gl = this.gl, texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    const filtering = nearest ? gl.NEAREST : gl.LINEAR;
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filtering], [gl.TEXTURE_MAG_FILTER, filtering], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    bitmap.close?.();
    return texture;
  }
  json(name, signal = this.pending?.signal) {
    return this.fetchAsset(name,signal,'json');
  }
  // Retry deadlines wake the renderer only while the current frame needs
  // that cap. No timer fetches data; renderCaps owns admission.
  syncBaseDemand(view) {
    this.baseDemand = view;
    if (!view) this.retireRelief(null, false);
    this.scheduleBaseRetry();
  }
  scheduleBaseRetry() {
    let deadline = Infinity;
    for (const [cap,state] of Object.entries(this.caps)) {
      if (!this.baseDemand?.[cap]) continue;
      for (const [key,work] of state.assetWork ?? []) {
        if (key==='relief' && this.baseReliefDemand===false) continue;
        if (!work.ready && !work.pending && !work.exhausted && work.notBefore !== undefined) {
          deadline = Math.min(deadline,work.notBefore);
        }
      }
      const satellite = state.satelliteWork;
      if (this.baseImageryDemand && satellite && !state.satellite && !state.satelliteFailed &&
          !satellite.pending && satellite.notBefore !== undefined) {
        deadline = Math.min(deadline,satellite.notBefore);
      }
      const depth = state.depthWork;
      if (this.baseDepthDemand && depth && !state.depth && !state.depthFailed &&
          !depth.pending && depth.notBefore !== undefined) {
        deadline = Math.min(deadline,depth.notBefore);
      }
    }
    if (this.baseDemand) for (const key of this.visibleKeys) {
      const work=this.tiles.get(key);
      if (work?.failed && !work.loading && !work.exhausted && work.notBefore !== undefined) {
        deadline=Math.min(deadline,work.notBefore);
      }
    }
    if (this.baseRetryDeadline === deadline) return;
    clearTimeout(this.baseRetryTimer);
    this.baseRetryTimer = undefined;
    this.baseRetryDeadline = deadline;
    if (!Number.isFinite(deadline)) return;
    const generation = this.generation;
    this.baseRetryTimer = setTimeout(() => {
      this.baseRetryTimer = undefined;
      this.baseRetryDeadline = undefined;
      if (this.generation === generation && this.baseDemand) this.map.triggerRepaint();
    }, Math.min(2147483647,Math.max(0,Math.ceil(deadline-performance.now()))));
  }
  // Allocate the base mesh once; the visible cap independently requests
  // each unresolved asset. A temporary error may not poison the cap.
  retireRelief(view, needed) {
    this.baseReliefDemand=needed;
    for (const [cap,state] of Object.entries(this.caps)) {
      if (needed && view?.[cap]) continue;
      const work=state.assetWork?.get('relief');
      if (!work?.controller) continue;
      const controller=work.controller;
      work.controller=undefined;
      work.pending=false;
      controller.abort();
    }
  }
  loadCap(cap, needsRelief=true) {
    const state=this.caps[cap],generation=this.generation;
    if(!state.disc){
      const disc=discMesh(cap);
      state.disc=this.upload(disc,'fill');state.reliefMesh=this.upload(disc,'relief');
      state.assetWork=new Map();
    }
    const request=(key,load,apply)=>{
      const work=state.assetWork.get(key) ?? {attempts:0};
      if(work.ready||work.pending||work.exhausted||(work.notBefore??0)>performance.now())return;
      state.assetWork.set(key,work);
      const controller=key==='relief'?new AbortController():undefined;
      work.controller=controller;
      work.pending=true;
      const live=()=>this.generation===generation&&this.caps[cap]===state&&work.controller===controller;
      Promise.resolve().then(()=>live()?load(controller?.signal):undefined).then(value=>{
        if(!live()){if(key==='relief'&&value)this.gl.deleteTexture(value);return;}
        apply(value);
        work.ready=true;
        this.map.triggerRepaint();
      }).catch(error=>{
        if(!live())return;
        recordPolarFailure(work,error);
        if(work.attempts===1)console.warn('Polar map data unavailable:',error.message);
      }).finally(()=>{
        if(!live())return;
        work.pending=false;
        work.controller=undefined;
        this.scheduleBaseRetry();
      });
    };
    request('index',()=>this.json(`${cap}-index.json`),index=>{state.index=index;});
    request('features',()=>this.json(`${cap}-features.json`),features=>{
      const areas=list=>this.upload(fillMesh(cap,(list||[]).map(rings=>rings.map(r=>decodeLine(r)))),'fill');
      state.water=areas(features.water);state.iceShelves=areas(features.iceShelves);
      state.runways=this.upload(lineMesh(cap,features.runways.map(r=>decodeLine(r))),'line');
      state.places=features.places.map(p=>({...p,lngLat:fromPolar(cap,[p.x,p.y])}));
    });
    if(needsRelief) request('relief',signal=>this.image(`${cap}-relief.png`,{signal}),texture=>{if(!texture)throw new Error('Polar relief texture unavailable');state.relief=texture;});
  }
  // Old polar snapshots contain only a relief slope texture, not depths.
  // Load the optional depth raster only when the visible frame uses it.
  // Validation prevents malformed indices from allocating unbounded GPU data.
  ensureDepth(cap, state) {
    const info = state.index?.depth, relief = state.index?.relief;
    if (!info || state.depth || state.depthLoading || state.depthFailed ||
        (state.depthWork?.notBefore ?? 0) > performance.now()) return;
    if (info.format !== POLAR_DEPTH_FORMAT || !Number.isSafeInteger(info.size) ||
        info.size < 2 || info.size > POLAR_DEPTH_MAX_SIDE || !Number.isFinite(info.x0) ||
        !Number.isFinite(info.step) || info.step <= 0 ||
        info.size !== relief?.size || info.x0 !== relief?.x0 ||
        info.step !== relief?.step || info.maxDepth !== DEPTH_LEVELS.at(-1)) {
      state.depthFailed = true;
      console.warn('Polar depth index is incompatible; retaining flat water fill');
      return;
    }
    const generation = this.generation, work = state.depthWork ??= {attempts:0};
    const live = () => generation === this.generation && this.caps[cap] === state;
    state.depthLoading = work.pending = true;
    this.image(`${cap}-depth.png`, {nearest:true, expectedSize:info.size}).then(texture => {
      if (!live()) { if (texture) this.gl.deleteTexture(texture); return; }
      if (!texture) throw new Error('Polar depth texture unavailable');
      state.depth = texture;
      if (this.baseDepthDemand && this.baseDemand?.[cap]) this.map.triggerRepaint();
    }).catch(error => {
      if (!live()) return;
      recordPolarFailure(work,error);
      state.depthFailed = work.exhausted;
      if (work.attempts === 1) console.warn('Polar depth texture unavailable; retaining fallback:', error.message);
    }).finally(() => {
      if (!live()) return;
      state.depthLoading = work.pending = false;
      this.scheduleBaseRetry();
    });
  }
  // The colour bands and interpolation are taken from bathymetry.mjs, exactly
  // as the ordinary atlas-depth water tiles. Only actual sampled valid ocean
  // depths receive paint; land and no-data remain transparent.
  drawDepth(state, shaderData, projection, fade, satellite = false) {
    const {x0, step, size} = state.index.depth;
    this.draw({...state.reliefMesh, kind:'depth'}, shaderData, projection, (gl, u) => {
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D, state.depth);
      gl.uniform1i(u.u_image, 0);
      gl.uniform3f(u.u_grid, x0, step, size);
      gl.uniform1fv(u['u_depth_stops[0]'], satellite ? SATELLITE_DEPTH_LEVELS : DEPTH_LEVELS);
      gl.uniform3fv(u['u_depth_colours[0]'], satellite ? SATELLITE_DEPTH_RGB : DEPTH_RGB);
      gl.uniform1f(u.u_opacity, fade);
    });
  }
  ensureSatellite(cap, state) {
    const info=state.index?.satellite;
    if(!info || state.satellite || state.satelliteLoading || state.satelliteFailed ||
      (state.satelliteWork?.notBefore??0)>performance.now())return;
    if(info.format!=='gibs-blue-marble-polar-v1' || info.size!==1024 || info.extent!==1048576 ||
      info.projection!==(cap==='north'?'EPSG:3413':'EPSG:3031')) {state.satelliteFailed=true;return;}
    const generation=this.generation, work=state.satelliteWork??={attempts:0};
    const live=()=>this.generation===generation&&this.caps[cap]===state;
    state.satelliteLoading=work.pending=true;
    this.image(`${cap}-satellite.jpg`,{expectedSize:1024}).then(texture=>{
      if(!live()){if(texture)this.gl.deleteTexture(texture);return;}
      if(!texture)throw new Error('Polar satellite texture unavailable');
      state.satellite=texture;
      if(this.baseImageryDemand&&this.baseDemand?.[cap])this.map.triggerRepaint();
    }).catch(error=>{
      if(!live())return;
      recordPolarFailure(work,error);
      state.satelliteFailed=work.exhausted;
    }).finally(()=>{
      if (!live())return;
      state.satelliteLoading=work.pending=false;
      this.scheduleBaseRetry();
    });
  }
  drawSatellite(cap,state,shaderData,projection,fade) {
    this.draw({...state.reliefMesh,kind:'satellite'},shaderData,projection,(gl,u)=>{
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,state.satellite);gl.uniform1i(u.u_image,0);
      gl.uniform3f(u.u_grid,polarSatelliteScale(cap),state.index.satellite.extent,0);
      gl.uniform1f(u.u_south,cap==='south'?1:0);gl.uniform1f(u.u_opacity,fade);
    });
  }
  // View keys, not the cap as a whole, own contour and Carto requests.
  // Keep the same cached record across retries so a repaint, pan or rapid
  // reversal cannot restart the backoff or duplicate an overlapping read.
  loadVisibleTile(key,detailed,build) {
    let tile=this.tiles.get(key);
    if (tile) this.tiles.delete(key); else tile={detailed,attempts:0};
    this.tiles.set(key,tile);
    if (tile.ready || tile.loading || tile.exhausted || (tile.notBefore??0)>performance.now()) return tile;
    const generation=this.generation, controller=new AbortController();
    const live=()=>generation===this.generation && this.tiles.get(key)===tile && tile.controller===controller;
    tile.controller=controller;
    tile.loading=true;
    this.json(`${key}.json`,controller.signal).then(data=>{
      if (!live()) return;
      tile.parts=[];
      const save=(mesh,kind)=>{
        const part=this.upload(mesh,kind);
        tile.parts.push(part);
        return part;
      };
      build(data,tile,save);
      tile.bytes=tile.parts.reduce((sum,mesh)=>sum+mesh.bytes,0)+(tile.places?.length??0)*256;
      tile.ready=true;
      tile.loading=false;
      tile.failed=false;
      this.map.triggerRepaint();
    }).catch(error=>{
      if (!live()) return;
      this.freeMesh(tile);
      tile.parts=[];
      tile.failed=true;
      recordPolarFailure(tile,error);
    }).finally(()=>{
      if (!live()) return;
      tile.loading=false;
      tile.controller=undefined;
      this.pruneTiles();
      this.scheduleBaseRetry();
    });
    return tile;
  }
  // Retire only non-overlapping reads after the complete frame selects keys.
  // Leave failed records subject to the same cache budget as other tiles.
  retireTiles(detailActive) {
    for (const [key,tile] of this.tiles) {
      if (this.visibleKeys.has(key)) continue;
      if (tile.loading) {
        const controller=tile.controller;
        tile.controller=undefined;
        tile.loading=false;
        controller?.abort();
        if (!tile.failed) this.tiles.delete(key);
      } else if (tile.detailed && tile.ready && !detailActive) {
        this.freeMesh(tile);
        this.tiles.delete(key);
      }
    }
  }
  // Contour tile: four meshes (land/seabed, fine/emphasised).
  loadTile(key) {
    const [cap,units,band]=key.split('-');
    return this.loadVisibleTile(key,Number(band)>0,({lines},tile,save)=>{
      const groups = {landMinor: new Map(), landMajor: new Map(), seabedMinor: new Map(), seabedMajor: new Map()};
      tile.labels = [];
      for (const [ele, major, ...values] of lines) {
        const group = groups[`${ele > 0 ? 'land' : 'seabed'}${major ? 'Major' : 'Minor'}`];
        if (!group.has(ele)) group.set(ele, {properties: {ele, level: major ? 1 : 0}, lines: []});
        const points = decodeLine(values);
        group.get(ele).lines.push(points);
        if (major && tile.labels.length < 128) {
          const label = polarContourLabel(cap, points, ele, units);
          if (label) tile.labels.push(label);
        }
      }
      Object.assign(tile, Object.fromEntries(Object.entries(groups).map(([key, group]) => {
        const lines = [], ranges = []; let offset = 0;
        for (const entry of group.values()) {
          const count = entry.lines.reduce((sum, line) => sum + Math.max(0, line.length - 1) * 6, 0);
          ranges.push({properties: entry.properties, count, offset});
          for (const line of entry.lines) lines.push(line);
          offset += count * 4;
        }
        // Four owned meshes as before; draw ranges retain actual contour
        // properties without duplicating buffers or losing depth information.
        return [key, {...save(lineMesh(cap, lines), 'line'), ranges}];
      })));
    });
  }
  loadDetailTile(key) {
    const cap=key.split('-')[0];
    return this.loadVisibleTile(key,true,(data,tile,save)=>{
      if (!data || typeof data!=='object' || Array.isArray(data)) throw new Error('Invalid polar Carto tile');
      const quantum = data.quantum || 0.001, decode = line => decodeLine(line, 0, line.length, quantum);
      const buildings = (data.buildings || []).map(rings => rings.map(decode));
      tile.buildings = save(fillMesh(cap, buildings), 'fill');
      // The Atlas style includes subdued footprints and independent outlines.
      const [tx,ty] = key.split('-').slice(2).map(Number), n = this.caps[cap].index?.carto?.n || 4;
      const size = 2 * CAP_RADIUS / n, x = -CAP_RADIUS + tx * size, y = -CAP_RADIUS + ty * size;
      tile.buildingOutlines = save(lineMesh(cap, detailOutlineLines(buildings, [x,y,x+size,y+size], quantum)), 'line');
      tile.aprons = save(fillMesh(cap, (data.aprons || []).map(rings => rings.map(decode))), 'fill');
      for (const kind of ['waterways', 'taxiways']) tile[kind] = save(lineMesh(cap, (data[kind] || []).map(decode)), 'line');
      // Roads and paths grouped by transportation class when the tile records
      // it; otherwise one unclassified group each, which no road filter matches.
      tile.lineGroups = transportationGroups(data).map(group => ({...group,
        mesh: save(lineMesh(cap, group.lines.map(decode)), 'line'), lines: undefined}));
      tile.places = (data.places || []).map(p => ({...p, lngLat: fromPolar(cap, [p.x, p.y])}));
    });
  }
  // Keep the visible working set; old views have a byte and count budget.
  pruneTiles(active=this.visibleKeys) {
    let bytes=[...this.tiles.values()].reduce((sum,t)=>sum+(t.bytes||0),0);
    for(const [key,tile] of this.tiles) {
      if(bytes<=this.maxTileBytes&&this.tiles.size<=this.maxTiles)break;
      if(active.has(key))continue;
      this.freeMesh(tile);this.tiles.delete(key);bytes-=tile.bytes||0;
    }
  }
  // Which caps and contour tiles the view shows: screen points sampled,
  // those on the globe within a cap taken into its polar plane.
  visible() {
    const {clientWidth: w, clientHeight: h} = this.map.getContainer(), seen = {north: null, south: null};
    const hidden = lngLat => this.map.transform?.isLocationOccluded?.(lngLat) === true;
    for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) {
      const {lng, lat} = this.map.unproject([w * i / 12, h * j / 12]);
      if (!Number.isFinite(lat) || Math.abs(lat) < MERCATOR_LIMIT - 3) continue;
      const cap = lat > 0 ? 'north' : 'south', [x, y] = toPolar(cap, [lng, lat]);
      const box = seen[cap] ||= [Infinity, Infinity, -Infinity, -Infinity];
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
    }
    // Sampling can miss a cap wholly between samples when zoomed out: then
    // take the pole's own position.
    for (const cap of ['north', 'south']) {
      if (seen[cap] || hidden({lng: 0, lat: cap === 'north' ? 89.9 : -89.9})) continue;
      const p = this.map.project([0, cap === 'north' ? 89.9 : -89.9]);
      if (p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h) seen[cap] = [-CAP_RADIUS, -CAP_RADIUS, CAP_RADIUS, CAP_RADIUS];
    }
    return seen;
  }
  // zoom: by the planet's size. MapLibre draws relief from elevation tiles
  // of 256 pixels, one zoom finer than the view; at the cap's edge, where a
  // Web Mercator tile covers cos 85.05° of its width on the ground, it
  // takes tiles about that much coarser.
  drawRelief(cap, state, shaderData, projection, zoom, fade, relief = RELIEF) {
    const {x0, step, size} = state.index.relief, edge = Math.cos(MERCATOR_LIMIT * Math.PI / 180);
    const tileZoom = Math.max(0, Math.min(15, Math.round(zoom + 1 + Math.log2(edge))));
    const colour = hex => rgba(hex);
    this.draw(state.reliefMesh, shaderData, projection, (gl, u) => {
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, state.relief); gl.uniform1i(u.u_image, 0);
      gl.uniform3f(u.u_grid, x0, step, size); gl.uniform1f(u.u_south, cap === 'south' ? 1 : 0);
      gl.uniform1f(u.u_zoom, tileZoom); gl.uniform1f(u.u_edge, edge);
      gl.uniform2f(u.u_light, relief.exaggeration, relief.direction * Math.PI / 180);
      gl.uniform4f(u.u_shadow, ...colour(relief.shadow)); gl.uniform4f(u.u_highlight, ...colour(relief.highlight)); gl.uniform4f(u.u_accent, ...colour(relief.accent));
      gl.uniform1f(u.u_opacity, fade);
    });
  }
  // A failure here (a shader the device cannot build) leaves the rest of
  // the map drawn: the caps are then given up, with one warning.
  // Query terrain in MapLibre's offscreen custom pass, before MapLibre
  // configures the translucent layer's colour, depth and stencil state.
  prerender(_gl, options) {
    this.preparedVisibility = undefined;
    if (this.broken || !((options.defaultProjectionData.projectionTransition ?? 0) > 0.01)
        || this.map.getProjection?.()?.type !== 'globe') return;
    try { this.preparedVisibility = this.visible(); }
    catch (error) { this.failRender(error); }
  }
  failRender(error) {
    this.visibleKeys=new Set();
    this.syncBaseDemand(null);
    this.retireTiles(false);
    this.broken = true;
    this.places([]);
    console.warn('Polar caps not drawn:', error?.message || error);
  }
  render(gl, options) {
    if (this.broken) return;
    const view = this.preparedVisibility;
    this.preparedVisibility = undefined;
    try { this.renderCaps(gl, options, view); }
    catch (error) { this.failRender(error); }
  }
  renderCaps(gl, options, view) {
    const projection = options.defaultProjectionData, transition = projection.projectionTransition ?? 0;
    // Only on the globe: on the flat map there is nothing beyond 85.05°.
    if (!view || !(transition > 0.01) || this.map.getProjection?.()?.type !== 'globe') { this.visibleKeys=new Set();this.syncBaseDemand(null);this.retireTiles(false);this.pruneTiles();this.places([]); return; }
    this.baseDemand = view;
    const center = this.map.getCenter();
    // Zoom by the planet's size (MapLibre's zoom depends on the latitude).
    const cameraZoom = this.map.getZoom(), zoom = globeGroundZoom(cameraZoom,center.lat);
    const fade = transition ** 4, units = this.units(), labels = [];
    // Line quads come in either winding, so nothing is culled.
    gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.visibleKeys=new Set();
    const imagery = this.imagery(), background = this.palette(), carto = background === 'carto', hybrid = background === 'hybrid', custom = background === 'map' || hybrid;
    this.baseImageryDemand = imagery;
    const mapPaint = custom ? polarStylePaint(this.map, cameraZoom, hybrid ? this.overlayVisibility : undefined) : null;
    this.baseDepthDemand = imagery || Boolean(mapPaint?.depthVisible);
    const colours = carto ? CARTO_COLOURS : {...COLOURS, ...mapPaint?.colours};
    const detailActive=(carto || custom) && Boolean(view.north || view.south);
    const terrain = this.relief();
    const needsRelief=imagery || (terrain && (!custom || mapPaint.reliefVisible));
    this.retireRelief(view, needsRelief);
    for (const cap of ['north', 'south']) {
      if (!view[cap]) continue;
      this.loadCap(cap, needsRelief);
      const state = this.caps[cap];
      if (imagery) {
        // This is derived terrain, not a satellite observation. Preserve the
        // actual depth/relief data and give older snapshots a flat fallback.
        this.fill(state.disc, options.shaderData, projection, rgba(cap === 'north' ? '#05162b' : '#e6eef5', fade));
        this.ensureSatellite(cap,state);
        if(state.satellite && !state.satelliteFailed)try {this.drawSatellite(cap,state,options.shaderData,projection,fade);}
        catch(error){state.satelliteFailed=true;console.warn('Polar satellite shader unavailable:',error.message);}
        this.fill(state.water, options.shaderData, projection, rgba('#05162b', fade));
        this.ensureDepth(cap, state);
        if (state.depth && !state.depthFailed) try {
          this.drawDepth(state, options.shaderData, projection, fade, true);
        } catch (error) {
          state.depthFailed = true;console.warn('Polar depth shader unavailable; retaining terrain fallback:', error.message);
        }
        this.fill(state.iceShelves, options.shaderData, projection, rgba('#cad8e6', fade));
        if (needsRelief && state.relief && state.index?.relief) this.drawRelief(cap, state, options.shaderData, projection, zoom, fade,
          cap === 'south' ? {...RELIEF, shadow:'#dce6f0',highlight:'#f7fbff',accent:'#cad8e6'} : RELIEF);

      }
      if (!imagery && custom) {
        if (mapPaint.backgroundVisible) this.fill(state.disc, options.shaderData, projection, rgba(colours.land, mapPaint.backgroundOpacity * fade));
        if (cap === 'north' && mapPaint.waterVisible) this.fill(state.disc, options.shaderData, projection, rgba(colours.water, mapPaint.waterOpacity * fade));
      } else if (!imagery) this.fill(state.disc, options.shaderData, projection, rgba(cap === 'north' ? colours.water : colours.land, fade));
      if (!imagery && (!custom || mapPaint.waterVisible)) this.fill(state.water, options.shaderData, projection, rgba(colours.water, (mapPaint?.waterOpacity ?? 1) * fade));
      // Ordinary layer order: water -> terrain-bathymetry -> ice shelves ->
      // hillshade and contours. The custom cap uses the same order.
      if (!imagery && custom && mapPaint.depthVisible) {
        this.ensureDepth(cap, state);
        if (state.depth && !state.depthFailed) try {
          this.drawDepth(state, options.shaderData, projection, mapPaint.depthOpacity * fade);
        } catch (error) {
          state.depthFailed = true;console.warn('Polar depth shader unavailable; retaining flat water fill:', error.message);
        }
      }
      if (!imagery && (!custom || mapPaint.iceShelfVisible)) this.fill(state.iceShelves, options.shaderData, projection, rgba(colours.iceShelf, (mapPaint?.iceShelfOpacity ?? 0.8) * fade));
      const contours = [];
      if (!imagery && needsRelief && state.relief && state.index?.relief) this.drawRelief(cap, state, options.shaderData, projection, zoom, fade, mapPaint?.relief);
      // The finest band prepared for this zoom (only the coarsest may exist).
      const bands = state.index?.units?.[units] || [], bandIndex = polarBandFor(zoom, background, bands.length), band = bands[bandIndex];
      if (band && terrain) {
        const size = 2 * CAP_RADIUS / band.n, [x0, y0, x1, y1] = view[cap];
        for (const key of band.tiles) {
          const [tx, ty] = key.split('-').map(Number), bx = -CAP_RADIUS + tx * size, by = -CAP_RADIUS + ty * size;
          if (bx > x1 || bx + size < x0 || by > y1 || by + size < y0) continue;
          const tileKey=`${cap}-${units}-${bandIndex}-${key}`;this.visibleKeys.add(tileKey);
          const tile = this.loadTile(tileKey);
          if (tile.loading || tile.failed) continue;
          if (zoom >= 8 && custom) for (const label of tile.labels || [])
            if (mapPaint.contourLabelVisible(label)) labels.push(label);
          for (const [part, kind, major] of [['seabedMinor', 'seabed', 0], ['seabedMajor', 'seabed', 1], ['landMinor', 'land', 0], ['landMajor', 'land', 1]]) {
            if (!custom && zoom < MIN_ZOOM[kind]) continue;
            const mesh = tile[part];
            if (custom) {
              for (const range of mesh?.ranges || []) {
                // Layer filters, not the mesh's storage sign, decide which
                // passes apply (terrain-contours also accepts depths at z7–9).
                const styles = [mapPaint.landContour(range.properties), ...mapPaint.seabedContours(range.properties)];
                for (const style of styles) if (style.visible) contours.push({id: style.id, mesh: {...mesh, ...range}, style});
              }
            } else if (imagery) {
              // Coarse ETOPO surface contours complement the imagery without
              // suggesting ice thickness or subglacial bedrock measurements.
              if(kind==='seabed' || cap==='south')this.line(mesh, options.shaderData, projection,
                rgba(kind==='seabed'?'#6e9db8':'#7892a5',0.25*fade),major?0.8:0.4);
            } else this.line(mesh, options.shaderData, projection,
              rgba(kind === 'land' ? colours.contourLand : colours.contourSeabed, ramp(OPACITY[kind], zoom) * fade), major ? 0.8 : 0.4);
          }
        }
      }
      if (imagery && !hybrid) continue;
      if (zoom >= MIN_ZOOM.runway && carto) this.line(state.runways, options.shaderData, projection, rgba(colours.runway, fade), 2);
      const detail = state.index?.carto;
      const detailTiles = [];
      if ((carto || custom) && detail && zoom >= Math.max(POLAR_DETAIL_ZOOM, detail.from)) {
        const size = 2 * CAP_RADIUS / detail.n, [x0, y0, x1, y1] = view[cap];
        for (const key of detail.tiles) {
          const [tx, ty] = key.split('-').map(Number), x = -CAP_RADIUS + tx * size, y = -CAP_RADIUS + ty * size;
          if (x > x1 || x + size < x0 || y > y1 || y + size < y0) continue;
          const tileKey = `${cap}-carto-${key}`; this.visibleKeys.add(tileKey);
          const tile = this.loadDetailTile(tileKey);
          if (tile.loading || tile.failed) continue;
          detailTiles.push(tile);
          if (carto) {
            this.fill(tile.aprons, options.shaderData, projection, rgba(colours.apron, fade));
            if (zoom >= 13) this.fill(tile.buildings, options.shaderData, projection, rgba(colours.building, fade));
            this.line(tile.waterways, options.shaderData, projection, rgba(colours.waterway, fade), 1);
            for (const group of tile.lineGroups) this.line(group.mesh, options.shaderData, projection,
              rgba(colours[group.kind === 'roads' ? 'road' : 'path'], fade), group.kind === 'roads' ? 2 : 1);
            this.line(tile.taxiways, options.shaderData, projection, rgba(colours.taxiway, fade), 2);
          }
          if (zoom >= 12 && (carto || mapPaint.placesVisible)) labels.push(...tile.places);
        }
      }
      if (custom) {
        // Complete one style layer across ALL visible detail tiles before the
        // next. Tile-local ordering still breaks overlapping edge geometry.
        // Each live road layer draws the polar lines its own filter accepts.
        const roadPasses = mapPaint.transportationLines().map(layer => [layer.id, () => {
          for (const tile of detailTiles) for (const group of tile.lineGroups) {
            const style = layer.style(group);
            if (style) this.line(group.mesh, options.shaderData, projection, rgba(style.colour, style.opacity * fade), style.width);
          }
        }]);
        const passes = [...roadPasses,
          ['context-transport-airport-area', () => {
            if (mapPaint.apronVisible) for (const tile of detailTiles)
              this.fill(tile.aprons, options.shaderData, projection, rgba(colours.apron, mapPaint.apronOpacity * fade));
          }],
          ['building-footprints', () => {
            if (mapPaint.buildingVisible) for (const tile of detailTiles)
              this.fill(tile.buildings, options.shaderData, projection, rgba(colours.building, mapPaint.buildingOpacity * fade));
          }],
          ['building-outlines', () => {
            if (mapPaint.buildingOutlineVisible) for (const tile of detailTiles)
              this.line(tile.buildingOutlines, options.shaderData, projection, rgba(colours.buildingOutline, mapPaint.buildingOutlineOpacity * fade), mapPaint.buildingOutlineWidth);
          }],
          ['context-transport-airport-runways', () => {
            if (mapPaint.airportVisible) this.line(state.runways, options.shaderData, projection, rgba(colours.runway, mapPaint.runwayOpacity * fade), mapPaint.runwayWidth);
            if (mapPaint.taxiwayVisible) for (const tile of detailTiles) this.line(tile.taxiways, options.shaderData, projection, rgba(colours.taxiway, mapPaint.taxiwayOpacity * fade), mapPaint.taxiwayWidth);
          }],
          ...['terrain-contours', 'terrain-seabed-contours', 'terrain-seabed-contours-close'].map(id => [id, () => {
            for (const contour of contours) if (contour.id === id)
              this.line(contour.mesh, options.shaderData, projection, rgba(contour.style.colour, contour.style.opacity * fade), contour.style.width);
          }]),
          ['waterway', () => {
            if (mapPaint.waterwayVisible) for (const tile of detailTiles) this.line(tile.waterways, options.shaderData, projection, rgba(colours.waterway, mapPaint.waterwayOpacity * fade), mapPaint.waterwayWidth);
          }],
        ];
        const layerIds = this.map.getLayersOrder?.();
        if (layerIds) {
          const order = new Map(layerIds.map((id, i) => [id, i]));
          passes.sort((a,b) => (order.get(a[0]) ?? Infinity) - (order.get(b[0]) ?? Infinity));
        }
        for (const [, draw] of passes) draw();
      }
      if (zoom >= MIN_ZOOM.places && state.places && (!custom || mapPaint.placesVisible)) labels.push(...state.places.filter(p => !this.map.transform?.isLocationOccluded?.({lng: p.lngLat[0], lat: p.lngLat[1]})));
    }
    this.retireTiles(detailActive);
    this.pruneTiles();
    const {clientWidth: width, clientHeight: height} = this.map.getContainer();
    this.scheduleBaseRetry();
    this.places(labels.filter(p => {
      if (this.map.transform?.isLocationOccluded?.({lng: p.lngLat[0], lat: p.lngLat[1]})) return false;
      const at = this.map.project(p.lngLat);
      return at.x >= -80 && at.x <= width + 80 && at.y >= -20 && at.y <= height + 20;
    }));
  }
}
