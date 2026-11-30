import Image from "next/image";

/** Logos recoloured for the dark cards whose white parts vanish on the light ones. Each has a -light twin in
    public/logos, and app/globals.css shows the one that suits the theme. */
const LIGHT_TWIN = new Set(["nextjs", "pandas"]);

/** A tool's logo from public/logos, decorative beside the tool's name. */
export function ToolLogo({ logo, size }: { logo: string; size: number }) {
  const image = (file: string, className?: string) => (
    <Image src={`/logos/${file}.svg`} alt="" width={size} height={size} className={className} />
  );
  if (!LIGHT_TWIN.has(logo)) return image(logo);
  return (
    <>
      {image(logo, "logo-on-dark")}
      {image(`${logo}-light`, "logo-on-light")}
    </>
  );
}
