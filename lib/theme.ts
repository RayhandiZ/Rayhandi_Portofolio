/** Colour theme on <html data-theme>: the daylight page by default, or the deep-sea one the visitor switches
    to. The boot script in components/root-document.tsx puts a saved choice back before the first paint. */
export type Theme = "dark" | "light";

export const THEME_STORAGE_KEY = "rz-theme";

/** The browser bar's colour in each theme: that theme's --bg in app/globals.css. */
const THEME_COLOR: Record<Theme, string> = { dark: "#051221", light: "#f3f7fb" };

export function readTheme(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function subscribeTheme(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return () => observer.disconnect();
}

function savedTheme(): Theme | null {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return saved === "light" || saved === "dark" ? saved : null;
  } catch {
    return null;
  }
}

/** The boot script has already applied a saved choice; React's development remount can reset <html> to the
    server's "light", so the switch puts it back when it mounts. In production this changes nothing. */
export function restoreTheme() {
  const saved = savedTheme();
  if (saved && readTheme() !== saved) document.documentElement.dataset.theme = saved;
}

export function syncThemeColor(theme: Theme) {
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", THEME_COLOR[theme]);
}

/** The fade that runs now. The switch pressed twice in a row starts the second one before the first has ended. */
let fade: ViewTransition | null = null;

/** Switches the page and remembers the choice. Where view transitions exist, the new theme fades in over the
    old one (.theme-fade in app/globals.css); with reduced motion it changes at once. */
export function applyTheme(theme: Theme) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Storage blocked: the switch still works for this page.
  }
  const root = document.documentElement;
  const swap = () => {
    root.dataset.theme = theme;
    syncThemeColor(theme);
  };
  const animated =
    window.matchMedia("(prefers-reduced-motion: no-preference)").matches &&
    typeof document.startViewTransition === "function";
  if (!animated) return swap();
  root.classList.add("theme-fade");
  const started = (fade = document.startViewTransition(swap));
  started.finished.finally(() => {
    // The class belongs to the latest fade, so an earlier one that was cut short leaves it alone.
    if (fade === started) root.classList.remove("theme-fade");
  });
}
