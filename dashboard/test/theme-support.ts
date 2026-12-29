import { readFileSync } from "node:fs";
import { join } from "node:path";

const WEB = join(import.meta.dirname, "..", "web");
export const THEME_FILES = ["theme/family.css", "theme/thurcast.css"];
export const readWeb = (file: string) => readFileSync(join(WEB, file), "utf8");

export type Scheme = "light" | "dark";
export type Rgb = [number, number, number];

const tokens = () =>
  new Map(
    THEME_FILES.flatMap((file) =>
      [...readWeb(file).matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(
        ([, name, value]) => [name, value] as [string, string],
      ),
    ),
  );

export function themeColours(scheme: Scheme): (name: string) => Rgb {
  const all = tokens();
  const resolve = (value: string): string => {
    const reference = /^var\((--[\w-]+)\)$/.exec(value);
    if (reference) return resolve(all.get(reference[1] as string) ?? `no token ${reference[1]}`);
    const pair = /^light-dark\((.+?), (.+)\)$/.exec(value);
    return pair ? resolve((scheme === "light" ? pair[1] : pair[2]) as string) : value;
  };
  return (name) => {
    const value = resolve(`var(${name})`);
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)?.[1];
    if (!hex) throw new Error(`${name} is not a plain colour: ${value}`);
    const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
    return [0, 2, 4].map((at) => Number.parseInt(full.slice(at, at + 2), 16)) as Rgb;
  };
}

export const rgbOf = (computed: string) => (computed.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number) as Rgb;

const luminance = (rgb: Rgb) => {
  const [r, g, b] = rgb.map((part) => {
    const share = part / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const contrast = (one: Rgb, other: Rgb) => {
  const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b) as [number, number];
  return (light + 0.05) / (dark + 0.05);
};
