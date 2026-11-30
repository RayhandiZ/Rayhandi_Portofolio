"use client";

import { useEffect, useLayoutEffect } from "react";
import { GlassSwitch } from "@zakisheriff/liquid-glass";
import { CONTENT } from "@/lib/content";
import { useHydrated, useTheme } from "@/lib/hooks";
import type { Lang } from "@/lib/i18n";
import { applyTheme, restoreTheme, syncThemeColor } from "@/lib/theme";

/** Dark mode, on or off: the library's GlassSwitch, its knob carrying a sun or a moon (app/globals.css).
    Off is the daylight page the site opens with. */
export function ThemeSwitch({ lang }: { lang: Lang }) {
  const theme = useTheme();
  const hydrated = useHydrated();
  const label = CONTENT[lang].nav.themeLabel;

  useLayoutEffect(restoreTheme, []);
  useEffect(() => syncThemeColor(theme), [theme]);

  return (
    <GlassSwitch
      // The server cannot read a saved theme, so the switch hydrates as off. Mounting it afresh once hydrated
      // shows it already on for a dark page, instead of sliding across on every load.
      key={hydrated ? "live" : "hydrating"}
      className="theme-switch"
      checked={theme === "dark"}
      onChange={(on) => applyTheme(on ? "dark" : "light")}
      aria-label={label}
      title={label}
    />
  );
}
