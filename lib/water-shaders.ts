/* The GPU programs behind lib/water-engine.ts, one per pass of a frame.

   1. Ripples: a height field on a coarse grid, stepped as a wave equation.
   2. Light: the same grid drawn as a mesh that refraction has bent. Where the bent mesh bunches up, sunlight
      gathers; that is what draws the bright lines on a pool floor (caustics). The idea is Evan Wallace's,
      "Rendering Realtime Caustics in WebGL".
   3. Page: the water's own colour, the light on it, calm areas behind text, and the closing name.

   Positions are CSS pixels from the top left of the screen unless a comment says cells. */

/** Grid cells kept beyond every edge of the screen, so bent light still covers the corners. */
export const MARGIN = 12;
/** Waves in the swell. */
export const SWELLS = 16;
/** Drops one ripple step can take. */
export const DROPS = 4;
/** Text blocks on screen at once that the water can go calm behind. */
export const CALMS = 16;
/** Projects on screen at once that can colour the water. */
export const POOLS = 8;

/** A single triangle that covers the whole target; the vertex number alone places it. */
export const COVER_VERTEX = /* glsl */ `#version 300 es
void main() {
  gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.);
}`;

export const RIPPLE_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;

uniform sampler2D uBefore;  // red: height, green: velocity
uniform vec2 uGrid;
uniform float uShift;       // cells the page has scrolled past the water since the last step
uniform vec4 uStroke;       // the pointer's path since the last step, from xy to zw, in cells
uniform float uForce;
uniform vec4 uDrops[${DROPS}];  // position and radius in cells, then force
out vec4 after;

void main() {
  vec2 at = gl_FragCoord.xy;
  vec2 cell = 1. / uGrid;
  vec2 uv = (at + vec2(0., uShift)) * cell;
  vec2 state = texture(uBefore, uv).rg;
  vec2 around = .25 * (
    texture(uBefore, uv + vec2(cell.x, 0.)).rg + texture(uBefore, uv - vec2(cell.x, 0.)).rg +
    texture(uBefore, uv + vec2(0., cell.y)).rg + texture(uBefore, uv - vec2(0., cell.y)).rg);
  // Neighbours drag on each other, so fine ripples die first and only the round ones travel.
  float velocity = mix(state.g, around.g, .08) + (around.r - state.r) * 1.25;
  velocity *= .988;

  // The pointer presses a soft furrow. Its ends fade with tanh so the pieces of one long stroke add up to an
  // even line instead of a string of beads.
  vec2 path = uStroke.zw - uStroke.xy;
  float reach = length(path);
  if (uForce > 0. && reach > .01) {
    vec2 along = path / reach;
    vec2 from = at - uStroke.xy;
    float x = dot(from, along);
    float y = dot(from, vec2(-along.y, along.x)) / 3.2;
    velocity -= uForce * .5 * (tanh(x / 2.8) - tanh((x - reach) / 2.8)) * exp(-y * y);
  }
  for (int i = 0; i < ${DROPS}; i++) {
    float r = length(at - uDrops[i].xy) / uDrops[i].z;
    velocity -= uDrops[i].w * exp(-r * r);
  }

  // The limits keep a frantic pointer from folding the surface into noise.
  velocity = clamp(velocity, -.28, .28);
  float height = clamp((state.r + velocity) * .996, -1., 1.);
  // Ripples die out in the margin instead of bouncing back into view.
  vec2 rim = min(at, uGrid - at);
  after = vec4(vec2(height, velocity) * smoothstep(0., 9., min(rim.x, rim.y)), 0., 1.);
}`;

export const LIGHT_VERTEX = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

uniform sampler2D uRipples;
uniform ivec2 uGrid;
uniform vec2 uSize;
uniform float uCell;    // CSS pixels per cell
uniform float uLag;     // pixels the page has scrolled past the water since the last ripple step
uniform float uFocus;   // depth of the floor: how far refraction carries the light
uniform float uRelief;  // height of the ripples against the swell
uniform vec4 uSwell[${SWELLS}];   // direction, wave number, steepness
uniform float uPhase[${SWELLS}];  // time and scroll are already in it
out float vSpread;

float height(ivec2 c) {
  return texelFetch(uRipples, clamp(c, ivec2(0), uGrid - 1), 0).r;
}

void main() {
  // One strip per instance: its vertices zigzag between two rows of the grid.
  ivec2 c = ivec2(gl_VertexID >> 1, gl_InstanceID + (gl_VertexID & 1));
  vec2 p = (vec2(c) - ${MARGIN}.) * uCell - vec2(0., uLag);

  // Slope and curvature of the surface, both exact, so the light shows no trace of the grid.
  vec2 slope = vec2(0.);
  float xx = 0., yy = 0., xy = 0.;
  for (int i = 0; i < ${SWELLS}; i++) {
    vec4 wave = uSwell[i];
    float angle = dot(wave.xy, p) * wave.z + uPhase[i];
    float bend = wave.w * sin(angle);
    slope += wave.xy * (wave.w / wave.z) * cos(angle);
    xx -= bend * wave.x * wave.x;
    yy -= bend * wave.y * wave.y;
    xy -= bend * wave.x * wave.y;
  }
  float here = height(c);
  float left = height(c - ivec2(1, 0)), right = height(c + ivec2(1, 0));
  float above = height(c - ivec2(0, 1)), below = height(c + ivec2(0, 1));
  float twist = .25 * (height(c + ivec2(1, 1)) + height(c - ivec2(1, 1)) - height(c + ivec2(1, -1)) - height(c + ivec2(-1, 1)));
  slope += vec2(right - left, below - above) * .5 * uRelief * uCell;
  xx += (right + left - 2. * here) * uRelief;
  yy += (below + above - 2. * here) * uRelief;
  xy += twist * uRelief;

  // Light bends away from the slope. How much a patch grows or shrinks on the way down (the determinant) is how
  // thinly its light is spread.
  vec2 floorAt = p - slope * uFocus;
  vSpread = (1. - xx * uFocus) * (1. - yy * uFocus) - xy * xy * uFocus * uFocus;
  gl_Position = vec4(floorAt.x / uSize.x * 2. - 1., 1. - floorAt.y / uSize.y * 2., 0., 1.);
}`;

export const LIGHT_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;

in float vSpread;
out vec4 light;

void main() {
  light = vec4(min(1. / max(abs(vSpread), .02), 7.));
}`;

export const PAGE_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

uniform sampler2D uLight;
uniform sampler2D uRipples;
uniform sampler2D uName;    // red: first name, green: last name in sans, blue: last name in serif
uniform vec2 uSize;
uniform vec2 uPixel;        // one canvas pixel in texture coordinates
uniform vec2 uGrid;
uniform float uCell;
uniform float uLag;
uniform float uTime;
uniform float uDrift;       // pixels the water has moved up with the scroll
uniform float uDark;        // 0: daylight, 1: deep sea
uniform float uStrength;
uniform vec2 uDepth;        // depth at the top and bottom of the screen: 0 at the start of the page, 1 at its end
uniform vec3 uShallow;
uniform vec3 uDeep;
uniform vec3 uGlow;
uniform vec3 uCalmTone;
uniform vec4 uCalm[${CALMS}];  // left, top, right, bottom
uniform int uCalmCount;
uniform vec3 uPool[${POOLS}];  // centre, then strength
uniform vec3 uPoolTone[${POOLS}];
uniform int uPoolCount;
uniform vec4 uNameBox;      // left, top, width, height; all zero while the name is not drawn
uniform vec4 uWordBox;      // the last name
uniform float uWipe;        // 0: last name in sans, 1: in serif
uniform vec3 uInk;
uniform vec3 uInkLit;
uniform vec3 uGradient[3];
out vec4 colour;

float ripple(vec2 p) {
  return texture(uRipples, ((p + vec2(0., uLag)) / uCell + ${MARGIN}.5) / uGrid).r;
}

/* Distance to the edge of a box, negative inside. */
float edge(vec2 p, vec4 box) {
  vec2 d = abs(p - (box.xy + box.zw) * .5) - (box.zw - box.xy) * .5;
  return length(max(d, 0.)) + min(max(d.x, d.y), 0.);
}

float hash(vec2 cell, uint salt) {
  uvec2 c = uvec2(ivec2(cell));
  uint h = c.x * 374761393u + c.y * 668265263u + salt * 2246822519u;
  h = (h ^ (h >> 13)) * 1274126177u;
  return float(h ^ (h >> 16)) / 4294967295.;
}

/* Plankton: at most one glowing speck per cell, drifting up and twinkling. */
float specks(vec2 p, float cell, uint salt) {
  vec2 q = p + vec2(0., uDrift + uTime * 9.);
  float a = hash(floor(q / cell), salt), b = hash(floor(q / cell), salt + 1u);
  vec2 centre = cell * (.2 + .6 * vec2(fract(a * 7.), b));
  centre.x += sin(uTime * .5 + a * 40.) * min(7., cell * .1);
  float radius = mix(.7, 2.1, b * b);
  float speck = 1. - smoothstep(radius - .6, radius + .9, length(fract(q / cell) * cell - centre));
  return speck * step(.5, a) * (.55 + .45 * sin(uTime * (.6 + a) + b * 30.));
}

/* The closing name at p: x the solid type, y the serif in the sea gradient, z the place along that gradient. */
vec3 nameAt(vec2 p) {
  vec2 uv = (p - uNameBox.xy) / uNameBox.zw;
  if (any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) return vec3(0.);
  // The sheet is drawn sharper than the canvas; pick the size that matches the canvas pixels.
  float shrink = float(textureSize(uName, 0).x) / uNameBox.z * uSize.x * uPixel.x;
  vec3 face = textureLod(uName, uv, max(log2(shrink), 0.)).rgb;
  // The same slanted wipe as .morph-word in app/globals.css.
  float x = dot(p - uWordBox.xy, vec2(.985, .174)) / dot(uWordBox.zw, vec2(.985, .174));
  float serif = 1. - smoothstep(uWipe * 1.3 - .3, uWipe * 1.3, x);
  return vec3(face.r + face.g * (1. - serif), face.b * serif, x);
}

/* The name lies on the floor: ripples and a slow swell bend it, a little differently per colour, and the light
   that crosses the floor crosses the letters too. */
vec3 withName(vec3 water, vec2 p, vec3 lit) {
  vec2 slope = .5 * vec2(
    ripple(p + vec2(uCell, 0.)) - ripple(p - vec2(uCell, 0.)),
    ripple(p + vec2(0., uCell)) - ripple(p - vec2(0., uCell)));
  vec2 bend = slope * 34. + 1.5 * vec2(
    sin(p.y * .045 + uTime * .9) + .6 * sin(p.x * .021 - uTime * .7),
    cos(p.x * .034 + uTime * .8));
  vec3 r = nameAt(p + bend * .9), g = nameAt(p + bend), b = nameAt(p + bend * 1.12);
  vec3 light = clamp(lit * 1.15, 0., 1.);
  float x = clamp(g.z, 0., 1.) * 2.;
  vec3 gradient = x < 1. ? mix(uGradient[0], uGradient[1], x) : mix(uGradient[1], uGradient[2], x - 1.);
  water = mix(water, mix(uInk, uInkLit, light), clamp(vec3(r.x, g.x, b.x), 0., 1.));
  return mix(water, mix(gradient, uInkLit, light * .8), clamp(vec3(r.y, g.y, b.y), 0., 1.));
}

void main() {
  vec2 uv = gl_FragCoord.xy * uPixel;
  vec2 p = vec2(uv.x, 1. - uv.y) * uSize;
  float depth = mix(uDepth.x, uDepth.y, 1. - uv.y);

  // Behind text the water evens out and keeps a quarter of its light. These amounts are what holds the small
  // type at 4.5:1 in both themes, even with a bright line passing under it.
  float calm = 0.;
  for (int i = 0; i < uCalmCount; i++) calm = max(calm, 1. - smoothstep(-10., 125., edge(p, uCalm[i])));
  float strength = uStrength * (1. - mix(.7, .8, uDark) * calm);

  // Where light gathers most, the bent mesh is thinner than a pixel and its lines come out dotted. Nine taps, a
  // pixel and a half apart, even that out. 1 is plain daylight, more is gathered light.
  vec2 tap = 1.5 / vec2(textureSize(uLight, 0));
  vec3 focus = vec3(0.);
  for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++)
      focus += texture(uLight, uv + vec2(x, y) * tap).rgb * (x == 0 ? .5 : .25) * (y == 0 ? .5 : .25);
  // At night most of the coloured fringe goes: on navy it would read as a hard blue outline.
  focus = mix(focus, vec3(dot(focus, vec3(1. / 3.))), uDark * .75);
  vec3 lit = 1. - exp(-max(focus - .62, 0.) * mix(.52, .38, uDark));
  vec3 shade = max(.92 - focus, 0.);

  vec3 base = mix(uShallow, uDeep, depth);
  vec3 glow = uGlow;
  // Each project colours the water on the empty side of the timeline.
  vec3 tone = vec3(0.);
  float tinted = 0.;
  for (int i = 0; i < uPoolCount; i++) {
    vec2 d = (p - uPool[i].xy) / 430.;
    float w = exp(-dot(d, d)) * uPool[i].z;
    tone += uPoolTone[i] * w;
    tinted += w;
  }
  if (tinted > .001) {
    tone /= tinted;
    tinted = min(tinted, 1.);
    base = mix(base, tone, tinted * mix(.72, .6, uDark));
    // By day two colours meet in grey, so the seam is lifted. At night the light takes the colour as well.
    base += (1. - uDark) * .1 * tinted * (1. - tinted);
    glow = mix(glow, tone * 2., uDark * .75 * tinted);
  }
  base = mix(base, uCalmTone, calm * mix(.68, .5, uDark));
  // At night the knots where several rays meet burn brighter and paler than the lines between them.
  vec3 knot = uDark * smoothstep(1.8, 9., focus);
  glow = mix(glow, vec3(1.), .4 * knot);

  vec3 water = base + (glow - base) * lit * strength * (mix(1., .6, uDark) + .3 * knot);
  water *= 1. - shade * strength * mix(.06, .3, uDark);

  // Deep-sea theme only: plankton that lights up where the water is stirred.
  if (uDark > .5) {
    vec2 stir = texture(uRipples, ((p + vec2(0., uLag)) / uCell + ${MARGIN}.5) / uGrid).rg;
    float wake = smoothstep(.05, .34, abs(stir.r) * .5 + abs(stir.g) * 1.6);
    float deep = smoothstep(.36, .66, depth);
    float plankton = 0.;
    if (deep > 0.) plankton += specks(p, 148., 3u) * deep * .8;
    if (wake > 0.) plankton += (specks(p, 31., 11u) + specks(p, 21., 23u) * .8) * wake * 1.7;
    water += vec3(.35, .78, 1.) * min(plankton, 1.4) * .8 * (1. - calm * .92);
    water += vec3(.03, .16, .24) * wake * .5 * (1. - calm * .7);
  }
  if (p.y > uNameBox.y && p.y < uNameBox.y + uNameBox.w) water = withName(water, p, lit);

  // Half a step of noise (Jorge Jimenez's gradient noise) keeps the long gradients from banding.
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  colour = vec4(water + (grain - .5) / 255., 1.);
}`;
