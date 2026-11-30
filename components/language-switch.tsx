"use client";

import { useEffect, useState } from "react";
import { GlassSwitch } from "@zakisheriff/liquid-glass";
import { CONTENT } from "@/lib/content";
import { HOME_PATH, LANGS, type Lang } from "@/lib/i18n";

const NAMES: Record<Lang, string> = { id: "Bahasa Indonesia", en: "English" };

/** ID or EN, as a GlassSwitch like the light mode switch beside it: the knob carries the page's language, off is
    Indonesian and on is English (app/globals.css). Each language is its own page, so switching loads the other one
    at the same section. Plain links stand in when script is unavailable. `paths` names the page in each language;
    it is the home page unless a case study passes its own. */
export function LanguageSwitch({
  lang,
  section = "",
  paths = HOME_PATH,
}: {
  lang: Lang;
  section?: string;
  paths?: Record<Lang, string>;
}) {
  const [english, setEnglish] = useState(lang === "en");
  const other: Lang = lang === "en" ? "id" : "en";
  const hrefFor = (target: Lang) =>
    paths[target] + (section && section !== "beranda" ? `#${section}` : "");

  // Coming back with the browser's Back button can restore this page as it was left, mid-switch.
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => {
      if (event.persisted) setEnglish(lang === "en");
    };
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, [lang]);

  const choose = (on: boolean) => {
    setEnglish(on);
    const target: Lang = on ? "en" : "id";
    if (target === lang) return;
    // Let the knob slide across before the other page loads.
    const settle = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 260;
    window.setTimeout(() => window.location.assign(hrefFor(target)), settle);
  };

  return (
    <div className="lang-switch">
      <GlassSwitch
        className="lang-toggle"
        checked={english}
        onChange={choose}
        aria-label={`${CONTENT[lang].nav.languageLabel}: English`}
        title={NAMES[other]}
      />
      <div className="lang-links">
        {LANGS.map((code) => (
          <a
            key={code}
            className="lang-link"
            href={paths[code]}
            hrefLang={code}
            lang={code}
            aria-label={NAMES[code]}
            aria-current={code === lang ? "page" : undefined}
          >
            {code.toUpperCase()}
          </a>
        ))}
      </div>
    </div>
  );
}
