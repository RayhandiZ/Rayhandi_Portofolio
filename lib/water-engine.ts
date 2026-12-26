import { readTheme, subscribeTheme } from "@/lib/theme";
import {
  CALMS,
  COVER_VERTEX,
  DROPS,
  LIGHT_FRAGMENT,
  LIGHT_VERTEX,
  MARGIN,
  PAGE_FRAGMENT,
  POOLS,
  RIPPLE_FRAGMENT,
  SWELLS,
} from "@/lib/water-shaders";

/* The sea behind the page: sunlight on the water, in the page's own colours, growing deeper with the scroll. The
   pointer, clicks and the timeline dots ripple it, each project tints it, and the closing name lies on its floor.
   Its colours and strength are the --water-* tokens in app/globals.css. lib/water.ts loads this file; without
   WebGL 2 the page simply keeps its plain backgrounds.

   A browser may have no graphics chip to offer, most often because graphics acceleration is switched off in its
   settings. Then the processor draws the water, sparingly: see PROCESSOR below.

   With reduced motion the water is one still picture that scrolls with the page: no swell, no ripples. */

export interface Water {
  /** A drop falls at this point of the screen, in CSS pixels. */
  drop(x: number, y: number): void;
  stop(): void;
}

/** Text the water goes calm behind. Cards are not listed: they have a ground of their own. */
const CALM_BEHIND = [
  ".hero-status",
  ".hero .eyebrow",
  ".hero-statement",
  ".hero-actions .button:not(.button-solid)",
  ".portrait figcaption > *",
  ".work .section-top",
  ".work .section-heading h2",
  ".work .section-heading > p",
  ".work-toolbar",
  ".timeline-when",
  ".work-foot",
  ".about-aside",
  ".about-copy",
  ".experience-section .section-top",
  ".experience-intro",
  ".roles",
  ".skills-section .section-top",
  ".skills-intro",
  ".skill-rows",
  ".contact-section .section-top",
  ".contact-copy",
  ".contact-form",
  ".footer",
].join(",");
/** The name in the hero, only in the dark theme: by day it is dark type, and light behind it sets it off. */
const CALM_AT_NIGHT = ".hero .name-first, .hero h1 em";

/** The light drifts by slower than the page, so it reads as lying below it. */
const PARALLAX = 0.35;
/** One ripple step, in ms. The steps keep their own clock, so ripples travel alike on every screen. */
const STEP = 1000 / 60;
/** Canvas pixels per CSS pixel. A device that cannot keep up moves along the list. */
const SHARPNESS = [1.5, 1, 0.75, 0.5];
/** The most canvas pixels and grid cells in one picture. The graphics chip has room for a 2560 by 1440 screen;
    larger ones get fewer canvas pixels per CSS pixel. */
const CHIP = { pixels: 3.7e6, cells: 36000 };
/** The processor needs every core for a picture, and the page waits meanwhile. So its pictures are coarser, and from
    one to the next it takes `pause` times as long as drawing one. `still` ms after the last scroll, move or click
    the water comes to rest, which costs nothing. A processor that needs more than `limit` ms leaves the page without
    water; with reduced motion every scrolled frame is drawn, so that has to be quicker. */
const PROCESSOR = { pixels: 1.5e5, cells: 6000, pause: 6, still: 4000, limit: { moving: 40, reduced: 16 } };
const MAX_LIGHT_PIXELS = 1e6;
/** Room around the closing name for it to sway in. */
const BLEED = 70;

interface Pass {
  program: WebGLProgram;
  at: Record<string, WebGLUniformLocation | null>;
}
interface Target {
  texture: WebGLTexture;
  buffer: WebGLFramebuffer;
  width: number;
  height: number;
}

export function createWater(canvas: HTMLCanvasElement): Water | null {
  // CSS hides the canvas where a moving ground is unwelcome (forced colours, more contrast).
  if (!canvas.offsetWidth) return null;
  const options: WebGLContextAttributes = {
    alpha: false,
    antialias: false,
    depth: false,
    powerPreference: "low-power",
  };
  // The first request is refused when only the processor could draw; the second one accepts that.
  const chip = canvas.getContext("webgl2", { ...options, failIfMajorPerformanceCaveat: true });
  const gl = chip ?? canvas.getContext("webgl2", options);
  // Off screen: the closing name is set on it, and it reads CSS colours.
  const paper = document.createElement("canvas").getContext("2d", { alpha: false });
  if (!gl || !paper) return null;
  return fill(canvas, gl, paper, !chip);
}

function fill(
  canvas: HTMLCanvasElement,
  gl: WebGL2RenderingContext,
  paper: CanvasRenderingContext2D,
  onProcessor: boolean,
): Water {
  const controller = new AbortController();
  const { signal } = controller;
  const moving = document.documentElement.classList.contains("motion");
  const parallax = moving ? PARALLAX : 1;

  /* Programs and textures. All of it is rebuilt if the browser takes the context away and gives it back. */
  let passes: { ripple: Pass; light: Pass; page: Pass } | null = null;
  let targets: { ripples: [Target, Target]; light: Target } | null = null;
  let nameTexture: WebGLTexture | null = null;

  function link(vertex: string, fragment: string) {
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type);
      if (!shader) continue;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    return program;
  }
  function pass(program: WebGLProgram): Pass {
    const at: Pass["at"] = {};
    const count: number = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i += 1) {
      const name = gl.getActiveUniform(program, i)?.name;
      if (name) at[name.replace("[0]", "")] = gl.getUniformLocation(program, name);
    }
    return { program, at };
  }
  function smooth(shrink: GLenum) {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, shrink);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  function target(width: number, height: number): Target {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, width, height);
    smooth(gl.LINEAR);
    const buffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, buffer, width, height };
  }
  function releaseTargets() {
    if (!targets) return;
    [...targets.ripples, targets.light].forEach(({ buffer, texture }) => {
      gl.deleteFramebuffer(buffer);
      gl.deleteTexture(texture);
    });
    targets = null;
  }
  function drawInto(to: Target | null, program: WebGLProgram) {
    gl.useProgram(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.buffer ?? null);
    gl.viewport(0, 0, to?.width ?? canvas.width, to?.height ?? canvas.height);
  }
  function bind(unit: number, texture: WebGLTexture | null) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
  }

  /* Sizes, in CSS pixels. */
  let width = 0;
  let height = 0;
  let cell = 8;
  let columns = 0;
  let rows = 0;
  let level = 0;
  const most = onProcessor ? PROCESSOR : CHIP;
  const scaleAt = (step: number) =>
    Math.min(window.devicePixelRatio || 1, SHARPNESS[step], Math.sqrt(most.pixels / (width * height)));
  function resize() {
    if (!passes || !canvas.offsetWidth) return;
    width = canvas.offsetWidth;
    height = canvas.offsetHeight;
    const area = width * height;
    // Larger cells on very large screens keep the grid at about the same size.
    cell = Math.max(8, Math.sqrt(area / most.cells));
    columns = Math.ceil(width / cell) + MARGIN * 2 + 1;
    rows = Math.ceil(height / cell) + MARGIN * 2 + 1;
    const scale = scaleAt(level);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    // The processor pays for the corners of the mesh, hardly for its pixels, so its light stays fine enough to keep
    // the lines whole.
    const lightScale = Math.min(1, onProcessor ? 1 : scale, Math.sqrt(MAX_LIGHT_PIXELS / area));
    releaseTargets();
    targets = {
      ripples: [target(columns, rows), target(columns, rows)],
      light: target(Math.round(width * lightScale), Math.round(height * lightScale)),
    };
    nameStale = true;
    // Drawn coarser than the page itself, letters would blur. Then the page keeps its own name.
    legible = scale >= Math.min(1, window.devicePixelRatio || 1);
    if (!legible) name?.classList.remove("is-sunk");
    // A new size empties the canvas, so nothing may skip the next drawing.
    drawnScroll = NaN;
    rippleScroll = window.scrollY;
    // Dragging the window edge makes every frame slow, which says nothing about the water's own pace.
    paces.length = 0;
  }

  /* The page around the water. */
  const calmByDay = [...document.querySelectorAll<HTMLElement>(CALM_BEHIND)];
  const calmAtNight = [...calmByDay, ...document.querySelectorAll<HTMLElement>(CALM_AT_NIGHT)];
  // Each project's pool of colour, in document coordinates, eased so a filter change glides instead of jumping.
  const pools = [...document.querySelectorAll<HTMLElement>(".timeline-item")].map((element) => ({
    element,
    x: 0,
    y: 0,
    strength: 0,
  }));

  /* Colours, read from the page's tokens. */
  function rgb(value: string) {
    // The 2D context turns any solid CSS colour into #rrggbb; a build may have shortened the one in the stylesheet.
    paper.fillStyle = "#000";
    paper.fillStyle = value.trim();
    const number = parseInt(String(paper.fillStyle).slice(1), 16);
    return [number >> 16, (number >> 8) & 255, number & 255].map((channel) => channel / 255);
  }
  function readColours() {
    const style = getComputedStyle(document.documentElement);
    const token = (name: string) => rgb(style.getPropertyValue(name));
    const strength = parseFloat(style.getPropertyValue("--water-strength"));
    return {
      dark: readTheme() === "dark" ? 1 : 0,
      strength: Number.isNaN(strength) ? 1 : strength,
      shallow: token("--water-shallow"),
      deep: token("--water-deep"),
      glow: token("--water-light"),
      calm: token("--water-calm"),
      ink: token("--water-name"),
      inkLit: token("--water-name-lit"),
      gradient: [token("--sea-foam"), token("--sea-light"), token("--sea")].flat(),
      pools: pools.map(({ element }) => rgb(getComputedStyle(element).getPropertyValue("--water-tint"))),
    };
  }
  let colours = readColours();

  /* The closing name. With a mouse and motion on, the water draws it in place of the page's own text, which stays
     where it is but clear. Touch scrolling runs ahead of any canvas, and the processor's pictures are too coarse
     for letters, so there the page keeps drawing it. */
  const name = document.querySelector<HTMLElement>(".footer-name");
  const word = name?.querySelector<HTMLElement>("em");
  const sinks = moving && !onProcessor && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  let legible = false;
  let nameStale = true;
  let nameSize = { width: 0, height: 0 };
  function drawName(element: HTMLElement) {
    nameStale = false;
    const box = element.getBoundingClientRect();
    nameSize = { width: box.width + BLEED * 2, height: box.height + BLEED * 2 };
    const scale = Math.min(2, gl.getParameter(gl.MAX_TEXTURE_SIZE) / nameSize.width);
    paper.canvas.width = nameSize.width * scale;
    paper.canvas.height = nameSize.height * scale;
    paper.setTransform(scale, 0, 0, scale, (BLEED - box.left) * scale, (BLEED - box.top) * scale);
    paper.globalCompositeOperation = "lighter";
    // Letter by letter, each where the browser has set it, so kerning and tracking come along. One colour
    // channel per face, because the scroll wipes the last name from sans to serif (lib/motion.ts).
    const range = document.createRange();
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const text = texts.currentNode as Text;
      const parent = text.parentElement as HTMLElement;
      const style = getComputedStyle(parent);
      paper.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      paper.fillStyle = parent.matches(".morph-sans") ? "#0f0" : parent.closest("em") ? "#00f" : "#f00";
      const ascent = paper.measureText("x").fontBoundingBoxAscent;
      [...text.data].forEach((letter, index) => {
        range.setStart(text, index);
        range.setEnd(text, index + 1);
        const { left, top } = range.getBoundingClientRect();
        paper.fillText(letter, left, top + ascent);
      });
    }
    nameTexture ??= gl.createTexture();
    bind(2, nameTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, paper.canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    smooth(gl.LINEAR_MIPMAP_LINEAR);
    element.classList.add("is-sunk");
  }

  /* What stirs the water, in screen pixels until a ripple step takes it. */
  const drops: Array<[x: number, y: number]> = [];
  const pointer = { x: NaN, y: NaN, fromX: NaN, fromY: NaN };
  let stirredAt = 0;
  function drop(x: number, y: number) {
    if (!moving || !passes || x <= 0 || y <= 0 || x >= width || y >= height) return;
    drops.push([x, y]);
    stirredAt = performance.now();
    wake();
  }

  /* The swell: waves from 92 to 470 px long, each turned from the last by the golden angle, so together they
     never line up into a pattern. A fixed seed gives every visit the same sea. */
  const swell = new Float32Array(SWELLS * 4);
  const swellStart: number[] = [];
  const swellPhase = new Float32Array(SWELLS);
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < SWELLS; i += 1) {
    const length = 92 * Math.pow(470 / 92, i / (SWELLS - 1));
    const turn = i * 2.399963 + random() * 0.8;
    const steepness = 0.27 * (0.7 + random() * 0.6);
    swell.set([Math.cos(turn), Math.sin(turn), (2 * Math.PI) / length, steepness], i * 4);
    swellStart.push(random() * 2 * Math.PI);
  }

  /* One frame, pass by pass. `scroll` is the page's scroll position for the whole frame. */
  let time = 20;
  let rippleScroll = window.scrollY;

  function stepRipples({ program, at }: Pass, { ripples }: NonNullable<typeof targets>, scroll: number) {
    const toCell = (value: number) => value / cell + MARGIN + 0.5;
    drawInto(ripples[1], program);
    bind(0, ripples[0].texture);
    gl.uniform2f(at.uGrid, columns, rows);
    gl.uniform1f(at.uShift, ((scroll - rippleScroll) * parallax) / cell);
    const falling = drops.splice(0, DROPS);
    gl.uniform4fv(
      at.uDrops,
      Array.from({ length: DROPS }, (_, i) =>
        falling[i] ? [toCell(falling[i][0]), toCell(falling[i][1]), 3.4, 0.5] : [0, 0, 1, 0],
      ).flat(),
    );
    const { x, y, fromX, fromY } = pointer;
    const reach = Math.hypot(x - fromX, y - fromY);
    // A leap means the pointer left and came back elsewhere, not that it crossed the water.
    const stroked = reach > 0 && reach < 240;
    gl.uniform1f(at.uForce, stroked ? 0.14 : 0);
    if (stroked) gl.uniform4f(at.uStroke, toCell(fromX), toCell(fromY), toCell(x), toCell(y));
    pointer.fromX = x;
    pointer.fromY = y;
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    ripples.reverse();
    rippleScroll = scroll;
  }

  function gatherLight({ program, at }: Pass, { ripples, light }: NonNullable<typeof targets>, scroll: number) {
    for (let i = 0; i < SWELLS; i += 1) {
      const number = swell[i * 4 + 2];
      // Longer waves travel faster, as they do at sea.
      const phase =
        swellStart[i] + time * Math.sqrt(16 * number) + scroll * parallax * swell[i * 4 + 1] * number;
      swellPhase[i] = phase % (2 * Math.PI);
    }
    drawInto(light, program);
    bind(0, ripples[0].texture);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.uniform2i(at.uGrid, columns, rows);
    gl.uniform2f(at.uSize, width, height);
    gl.uniform1f(at.uCell, cell);
    gl.uniform1f(at.uLag, (scroll - rippleScroll) * parallax);
    gl.uniform1f(at.uRelief, 19.5);
    gl.uniform4fv(at.uSwell, swell);
    gl.uniform1fv(at.uPhase, swellPhase);
    const drawMesh = (bend: number) => {
      gl.uniform1f(at.uFocus, 0.92 * bend);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, columns * 2, rows - 1);
    };
    // Red, green and blue bend by slightly different amounts, which gives the bright lines their fine
    // coloured edges. In the processor's coarser picture those would break up into coloured dashes.
    if (onProcessor) drawMesh(1);
    else
      [0.94, 1, 1.06].forEach((bend, channel) => {
        gl.colorMask(channel === 0, channel === 1, channel === 2, false);
        drawMesh(bend);
      });
    gl.colorMask(true, true, true, true);
    gl.disable(gl.BLEND);
  }

  function paint({ program, at }: Pass, { ripples, light }: NonNullable<typeof targets>, scroll: number, ease: number) {
    // Where things are on the page, all read before anything is drawn so the browser lays it out only once.
    const length = document.documentElement.scrollHeight;
    const calm = (colours.dark ? calmAtNight : calmByDay)
      .map((element) => element.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.bottom > -125 && box.top < height + 125)
      .slice(0, CALMS);
    pools.forEach((pool) => {
      const box = pool.element.getBoundingClientRect();
      const shown = box.width > 0;
      if (shown) {
        const x = box.left + box.width * (pool.element.classList.contains("timeline-left") ? 0.8 : 0.2);
        const y = box.top + box.height / 2 + scroll;
        // One that was gone comes back where it belongs instead of travelling there.
        const pace = pool.strength < 0.01 ? 1 : ease;
        pool.x += (x - pool.x) * pace;
        pool.y += (y - pool.y) * pace;
      }
      pool.strength += ((shown ? 1 : 0) - pool.strength) * ease;
    });
    const near = pools
      .map((pool, index) => ({ ...pool, y: pool.y - scroll, tone: colours.pools[index] }))
      .filter((pool) => pool.strength > 0.01 && pool.y > -1100 && pool.y < height + 1100)
      .slice(0, POOLS);
    let nameBox: DOMRect | null = null;
    let wordBox: DOMRect | null = null;
    let wipe = 1;
    if (sinks && legible && name && word) {
      const box = name.getBoundingClientRect();
      if (box.top < height + BLEED) {
        if (nameStale) drawName(name);
        nameBox = box;
        wordBox = word.getBoundingClientRect();
        wipe = parseFloat(word.querySelector<HTMLElement>(".morph-word")?.style.getPropertyValue("--p") || "1");
      }
    }

    drawInto(null, program);
    bind(0, light.texture);
    bind(1, ripples[0].texture);
    bind(2, nameTexture);
    gl.uniform1i(at.uLight, 0);
    gl.uniform1i(at.uRipples, 1);
    gl.uniform1i(at.uName, 2);
    gl.uniform2f(at.uSize, width, height);
    gl.uniform2f(at.uPixel, 1 / canvas.width, 1 / canvas.height);
    gl.uniform2f(at.uGrid, columns, rows);
    gl.uniform1f(at.uCell, cell);
    gl.uniform1f(at.uLag, (scroll - rippleScroll) * parallax);
    gl.uniform1f(at.uTime, time);
    gl.uniform1f(at.uDrift, scroll * parallax);
    gl.uniform1f(at.uDark, colours.dark);
    gl.uniform1f(at.uStrength, colours.strength);
    gl.uniform2f(at.uDepth, scroll / length, (scroll + height) / length);
    gl.uniform3fv(at.uShallow, colours.shallow);
    gl.uniform3fv(at.uDeep, colours.deep);
    gl.uniform3fv(at.uGlow, colours.glow);
    gl.uniform3fv(at.uCalmTone, colours.calm);
    gl.uniform1i(at.uCalmCount, calm.length);
    if (calm.length) gl.uniform4fv(at.uCalm, calm.flatMap((box) => [box.left, box.top, box.right, box.bottom]));
    gl.uniform1i(at.uPoolCount, near.length);
    if (near.length) {
      gl.uniform3fv(at.uPool, near.flatMap((pool) => [pool.x, pool.y, pool.strength]));
      gl.uniform3fv(at.uPoolTone, near.flatMap((pool) => pool.tone));
    }
    if (nameBox && wordBox) {
      gl.uniform4f(at.uNameBox, nameBox.left - BLEED, nameBox.top - BLEED, nameSize.width, nameSize.height);
      gl.uniform4f(at.uWordBox, wordBox.left, wordBox.top, wordBox.width, wordBox.height);
      gl.uniform1f(at.uWipe, wipe);
      gl.uniform3fv(at.uInk, colours.ink);
      gl.uniform3fv(at.uInkLit, colours.inkLit);
      gl.uniform3fv(at.uGradient, colours.gradient);
    } else gl.uniform4f(at.uNameBox, 0, 0, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /* Pace, judged forty frames at a time and only while the page scrolls. That is when every frame is drawn and a
     slow one shows, and it keeps a theme change or a filter, slow for a moment, from being taken for slow water.
     When most of the frames were slow, the sharpness goes down a step. If that does not make them faster, something
     else holds the page back (a battery saver, say), and the sharpness returns for good. */
  const paces: number[] = [];
  let before = 0;
  let sharper = 0;
  // On the processor the cost of each picture sets the pace instead.
  let settled = onProcessor;
  function judge(delta: number) {
    if (settled || delta > 250) return;
    paces.push(delta);
    if (paces.length < 40) return;
    const pace = paces.sort((a, b) => a - b)[20];
    paces.length = 0;
    const helped = !before || pace < before * 0.85;
    before = 0;
    if (!helped) {
      settled = true;
      level = sharper;
      resize();
    } else if (pace > 24) {
      // A plain 1x screen is already past the first step, so the next one is the first that makes a difference.
      const next = SHARPNESS.findIndex((_, step) => scaleAt(step) < scaleAt(level));
      if (next < 0) return;
      before = pace;
      sharper = level;
      level = next;
      resize();
    }
  }

  /* What a picture costs the processor, in ms. One slow picture says little, so the figure drops at once but climbs
     by a tenth at a time. */
  let cost = Infinity;
  function weigh(start: number) {
    // Reading a pixel back waits for the picture to be done.
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    cost = Math.min(performance.now() - start, cost * 1.1);
  }

  let running = false;
  let wokenAt = 0;
  // Until then the page's opening needs the processor more: the water does not flow yet, and a new picture now and
  // then keeps it calm behind the letters as they arrive.
  let openingUntil = 0;
  // How fast the swell runs: 1 as designed, 0 at rest. Only the processor lets it rest.
  let flow = onProcessor ? 0 : 1;
  let last = 0;
  let drawnAt = 0;
  let drawnScroll = NaN;
  let owed = 0;
  function frame(now: number) {
    if (signal.aborted || !passes || !targets) return;
    const scroll = window.scrollY;
    const delta = now - last;
    last = now;
    const opening = now < openingUntil;
    const resting = onProcessor && now - Math.max(wokenAt, openingUntil) > PROCESSOR.still;
    if (onProcessor) {
      // Where pictures come seldom, the swell runs slower too, so it moves in small steps instead of leaps.
      const pace = opening || resting ? 0 : Math.min(1, 10 / cost);
      flow += (pace - flow) * (1 - Math.exp(-delta / 700));
    }
    if (moving && !(resting && flow < 0.02)) requestAnimationFrame(frame);
    else running = false;
    if (moving) {
      if (scroll !== drawnScroll) judge(delta);
      owed = Math.min(owed + delta, 50);
      time += (Math.min(delta, 50) / 1000) * flow;
      // Every frame while the page scrolls, 60 to 80 a second while ripples run, and half of that at rest: the
      // swell alone is slow enough, and it spares the battery of someone who is reading.
      if (
        onProcessor
          ? now - drawnAt < (opening ? 400 : cost * PROCESSOR.pause)
          : scroll === drawnScroll && now - drawnAt < (now - stirredAt < 3000 ? 10 : 24)
      )
        return;
      // A long jump carries the old ripples off the screen at once.
      while (owed >= STEP || Math.abs(scroll - rippleScroll) * parallax > cell * 2) {
        owed = Math.max(0, owed - STEP);
        stepRipples(passes.ripple, targets, scroll);
      }
    } else rippleScroll = scroll;
    draw(now, scroll);
    canvas.classList.add("is-on");
  }
  function draw(now: number, scroll: number) {
    if (!passes || !targets) return;
    const start = performance.now();
    const ease = moving && drawnAt ? 1 - Math.exp((drawnAt - now) / 180) : 1;
    drawnAt = now;
    drawnScroll = scroll;
    gatherLight(passes.light, targets, scroll);
    paint(passes.page, targets, scroll, ease);
    if (onProcessor) weigh(start);
  }
  function wake() {
    wokenAt = performance.now();
    openingUntil = 0;
    if (running || signal.aborted || !passes) return;
    running = true;
    last = wokenAt;
    pointer.fromX = pointer.x;
    pointer.fromY = pointer.y;
    requestAnimationFrame(frame);
  }

  function build() {
    // Ripples and light need more than eight bits per channel.
    if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) return;
    const parallel = gl.getExtension("KHR_parallel_shader_compile");
    const programs = [
      link(COVER_VERTEX, RIPPLE_FRAGMENT),
      link(LIGHT_VERTEX, LIGHT_FRAGMENT),
      link(COVER_VERTEX, PAGE_FRAGMENT),
    ];
    // Compiling takes a while; where the browser does it in the background, ask now and then instead of waiting.
    (function check() {
      if (signal.aborted || gl.isContextLost()) return;
      if (
        parallel &&
        programs.some((program) => !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR))
      ) {
        window.setTimeout(check, 50);
        return;
      }
      const failed = programs.find((program) => !gl.getProgramParameter(program, gl.LINK_STATUS));
      if (failed) {
        console.warn("The water behind the page could not start:", gl.getProgramInfoLog(failed));
        return;
      }
      const [ripple, light, page] = programs.map(pass);
      passes = { ripple, light, page };
      resize();
      if (onProcessor) {
        // Three pictures nobody sees yet show whether it is quick enough. The first also readies the programs.
        for (let i = 0; i < 3; i += 1) draw(performance.now(), window.scrollY);
        if (cost > PROCESSOR.limit[moving ? "moving" : "reduced"]) return stop();
        canvas.classList.add("is-on");
      }
      wake();
      if (onProcessor) openingUntil = wokenAt + PROCESSOR.still;
    })();
  }

  const on = (source: EventTarget, type: string, handler: (event: Event) => void) =>
    source.addEventListener(type, handler, { signal });
  window.addEventListener("scroll", wake, { passive: true, signal });
  window.addEventListener(
    "pointermove",
    ({ pointerType, clientX, clientY }) => {
      if (pointerType === "touch") return;
      stirredAt = performance.now();
      pointer.x = clientX;
      pointer.y = clientY;
      if (Number.isNaN(pointer.fromX)) {
        pointer.fromX = clientX;
        pointer.fromY = clientY;
      }
      if (moving) wake();
    },
    { passive: true, signal },
  );
  on(document.documentElement, "pointerleave", () => {
    pointer.x = pointer.y = pointer.fromX = pointer.fromY = NaN;
  });
  on(window, "click", (event) => {
    const { detail, clientX, clientY } = event as MouseEvent;
    // A click made with the keyboard has no place on the screen.
    if (detail > 0) drop(clientX, clientY);
  });
  on(canvas, "webglcontextlost", (event) => {
    // Marking it handled is what lets the browser give the context back later.
    event.preventDefault();
    passes = targets = nameTexture = null;
    running = false;
    canvas.classList.remove("is-on");
  });
  on(canvas, "webglcontextrestored", build);
  const unwatchTheme = subscribeTheme(() => {
    colours = readColours();
    wake();
  });
  const sizes = new ResizeObserver((entries) => {
    nameStale = true;
    if (entries.some((entry) => entry.target === canvas)) {
      resize();
      // Drawn again at once, or the browser would show the emptied canvas as a black flash.
      draw(performance.now(), window.scrollY);
    }
    wake();
  });
  sizes.observe(canvas);
  // Content that grows or shrinks (the project filter) moves everything below it.
  sizes.observe(document.body);
  if (sinks) name?.querySelectorAll<HTMLElement>("em, span").forEach((part) => sizes.observe(part));

  function stop() {
    controller.abort();
    unwatchTheme();
    sizes.disconnect();
    canvas.classList.remove("is-on");
    name?.classList.remove("is-sunk");
    releaseTargets();
    gl.deleteTexture(nameTexture);
    if (passes) Object.values(passes).forEach(({ program }) => gl.deleteProgram(program));
    passes = null;
  }
  build();

  return { drop, stop };
}
