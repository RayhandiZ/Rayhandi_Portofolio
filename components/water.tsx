"use client";

import { useEffect, useRef } from "react";
import { startWater } from "@/lib/water";

/** The canvas behind the page that lib/water-engine.ts fills with water from the Project section down. It stays
    clear until the first frame is drawn, so without WebGL or JavaScript the page keeps its plain backgrounds. */
export function Water() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => (canvas.current ? startWater(canvas.current) : undefined), []);
  return <canvas ref={canvas} className="water" aria-hidden="true" />;
}
