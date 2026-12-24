import { introRevealed } from "@/lib/intro";
import type { Water } from "@/lib/water-engine";

/* Loads the sea behind the page (lib/water-engine.ts) once the opening has played and the browser has time to
   spare, so the first screen neither downloads it nor waits for it. */

let water: Water | null = null;

const idle = () =>
  new Promise<void>((resolve) => {
    // Safari has no requestIdleCallback.
    if (typeof window.requestIdleCallback === "function")
      window.requestIdleCallback(() => resolve(), { timeout: 1500 });
    else window.setTimeout(resolve, 200);
  });

/** Fills the canvas with water and returns the function that stops it. */
export function startWater(canvas: HTMLCanvasElement): () => void {
  let stopped = false;
  const start = async () => {
    await idle();
    await introRevealed();
    await idle();
    if (stopped) return;
    const { createWater } = await import("@/lib/water-engine");
    if (!stopped) water = createWater(canvas);
  };
  // If the engine cannot be fetched, the page keeps its plain backgrounds.
  start().catch(() => {});
  return () => {
    stopped = true;
    water?.stop();
    water = null;
  };
}

/** Lets a drop fall into the water at this point of the screen. Nothing happens where there is no water. */
export function dropAt(x: number, y: number) {
  water?.drop(x, y);
}
