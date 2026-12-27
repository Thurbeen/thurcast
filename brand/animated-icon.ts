import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MASTER } from "./icons.ts";

export const ANIMATED = join(dirname(fileURLToPath(import.meta.url)), "icon-animated.svg");

const CUBE_TOP = { x: 32, y: 15.13, radiusX: 9, radiusY: 5.13 };
const LEFT_FACE = "M23 15.13L32 20.26V30.26L23 25.13Z";
const RIGHT_FACE = "M41 15.13L32 20.26V30.26L41 25.13Z";
const TOP_FACE = "M32 10L41 15.13L32 20.26L23 15.13Z";
const LEFT_SHADE = "#3cc84a";
const RIGHT_SHADE = "#23862f";
const STATIONS = [
  { x: 10, colour: "#6eff6e", pulse: "#6eff6e", route: "M32 37V43H15V47", pulseSeconds: 0.5, litAt: 2.5 },
  { x: 27, colour: "#ffb627", pulse: "#ffb627", route: "M32 37V47", pulseSeconds: 0.4, litAt: 2.4 },
  { x: 44, colour: "#ff5c54", pulse: "#f5e6e0", route: "M32 37V43H49V47", pulseSeconds: 0.5, litAt: 2.5 },
];

const TURN_STARTS_AT = 0.3;
const PULSE_STARTS_AT = 2.1;
const STEADY_QUARTER_SECONDS = 0.4;
const STEADY_QUARTERS = 3;
const LAST_QUARTER_SECONDS = 0.8;
const EVEN_FRAMES = Array.from({ length: 13 }, (_, i) => i / 12);
const FRAMES_NEAR_EDGE_ON = [22, 23, 25, 26].map((i) => i / 48);
const TURNED = [...EVEN_FRAMES, ...FRAMES_NEAR_EDGE_ON].sort((a, b) => a - b);
const EDGE_ON_MARGIN_DEGREES = 1;
const FACES = [
  { name: "left", restsAt: 180, entersAt: 270 },
  { name: "right", restsAt: 90, entersAt: 180 },
  { name: "away", restsAt: 90, entersAt: 90 },
];
const VISIBLE_FROM = 45;
const VISIBLE_TO = 225;

const round = (value: number) => String(Number(value.toFixed(3)));

function topCorner(degrees: number) {
  const angle = (degrees * Math.PI) / 180;
  return { x: CUBE_TOP.x + CUBE_TOP.radiusX * Math.cos(angle), y: CUBE_TOP.y + CUBE_TOP.radiusY * Math.sin(angle) };
}

function faceTransform(restsAt: number, degrees: number): string {
  const [from, to] = [topCorner(degrees), topCorner(degrees - 90)];
  const [restFrom, restTo] = [topCorner(restsAt), topCorner(restsAt - 90)];
  const restWidth = restTo.x - restFrom.x;
  const scale = (to.x - from.x) / restWidth;
  const slope = (to.y - from.y - (restTo.y - restFrom.y)) / restWidth;
  const skew = (Math.atan2(slope, scale) * 180) / Math.PI;
  const [x, y] = [from.x - scale * restFrom.x, from.y - slope * restFrom.x - restFrom.y];
  return `translate(${round(x)}px,${round(y)}px) skewY(${round(skew)}deg) scaleX(${round(scale)})`;
}

const channelsOf = (colour: string) => [1, 3, 5].map((i) => Number.parseInt(colour.slice(i, i + 2), 16));

function faceShade(degrees: number): string {
  const towardsRight = (180 - degrees) / 90;
  const right = channelsOf(RIGHT_SHADE);
  const channels = channelsOf(LEFT_SHADE).map((left, i) => Math.round(left + (right[i] - left) * towardsRight));
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function quarterTurn(name: string, face: (typeof FACES)[number], timeOf: (turned: number) => number): string {
  const frames = TURNED.map((turned) => {
    const degrees = face.entersAt - 90 * turned;
    const visible = degrees >= VISIBLE_FROM && degrees <= VISIBLE_TO;
    const drawn = Math.min(
      Math.max(degrees, VISIBLE_FROM + EDGE_ON_MARGIN_DEGREES),
      VISIBLE_TO - EDGE_ON_MARGIN_DEGREES,
    );
    return `${round(timeOf(turned) * 100)}%{transform:${faceTransform(face.restsAt, drawn)};fill:${faceShade(drawn)};opacity:${visible ? 1 : 0}}`;
  });
  return `@keyframes ${name}{${frames.join("")}}`;
}

const steadyTime = (turned: number) => turned;
const slowingTime = (turned: number) => 1 - Math.sqrt(1 - turned);
const SLOWING = "cubic-bezier(.3333,.6667,.6667,1)";

const turnAnimation = (steady: string, last: string, lastEase = "linear") =>
  `animation:${steady} ${STEADY_QUARTER_SECONDS}s linear var(--at) ${STEADY_QUARTERS} backwards,${last} ${LAST_QUARTER_SECONDS}s ${lastEase} calc(var(--at) + ${STEADY_QUARTER_SECONDS * STEADY_QUARTERS}s) forwards`;

const STYLE = [
  "[data-a]{animation:var(--for,.01s) var(--ease,ease-out) var(--at,0s) both}",
  "[data-a=fade]{animation-name:a-fade}",
  "[data-a=pulse]{stroke-dasharray:.3 1;animation-name:a-pulse;--ease:ease-in;animation-fill-mode:none}",
  "[data-a=flash]{transform-box:fill-box;transform-origin:center;animation-name:a-flash}",
  "@keyframes a-fade{from{opacity:0}}",
  "@keyframes a-pulse{from{stroke-dashoffset:1.6;opacity:1}to{stroke-dashoffset:.3;opacity:1}}",
  "@keyframes a-flash{35%{fill:var(--glow);transform:scale(1.15)}}",
  ...FACES.flatMap((face) => [
    `[data-a=turn-${face.name}]{${turnAnimation(`t-${face.name}`, `t-${face.name}-end`)}}`,
    quarterTurn(`t-${face.name}`, face, steadyTime),
    quarterTurn(`t-${face.name}-end`, face, slowingTime),
  ]),
  `[data-a=turn-top]{transform-origin:${CUBE_TOP.x}px ${CUBE_TOP.y}px;${turnAnimation("t-top", "t-top", SLOWING)}}`,
  `@keyframes t-top{from{transform:scaleY(.57) rotate(90deg) scaleY(1.754386)}to{transform:scaleY(.57) rotate(0deg) scaleY(1.754386)}}`,
  "@media (prefers-reduced-motion:reduce){[data-a]{animation:none}}",
].join("\n");

const move = (name: string, at: number, more = "") => `data-a="${name}" style="--at:${at}s${more}"`;

function replaceOnce(svg: string, part: string, replacement: string): string {
  if (svg.split(part).length !== 2) throw new Error(`icon.svg must hold this once: ${part}`);
  return svg.replace(part, () => replacement);
}

export function animatedIcon(master: string): string {
  const [open, tile, mark, ...close] = master.split("\n");
  const leaving = `<path ${move("turn-away", TURN_STARTS_AT)} opacity="0" d="${RIGHT_FACE}" fill="${RIGHT_SHADE}"/>`;
  const pulses = STATIONS.map(
    ({ route, pulse, pulseSeconds }) =>
      `<path ${move("pulse", PULSE_STARTS_AT, `;--for:${pulseSeconds}s`)} opacity="0" pathLength="1" d="${route}" fill="none" stroke="${pulse}" stroke-width="3" stroke-linecap="round"/>`,
  ).join("");
  const boxes = '<g stroke-width="2.4"';

  let moving = mark.trim();
  moving = replaceOnce(
    moving,
    `<path d="${TOP_FACE}"`,
    `${leaving}<path ${move("turn-top", TURN_STARTS_AT)} d="${TOP_FACE}"`,
  );
  moving = replaceOnce(
    moving,
    `<path d="${LEFT_FACE}" fill="${LEFT_SHADE}"`,
    `<path ${move("turn-left", TURN_STARTS_AT)} d="${LEFT_FACE}" fill="${LEFT_SHADE}"`,
  );
  moving = replaceOnce(
    moving,
    `<path d="${RIGHT_FACE}" fill="${RIGHT_SHADE}"`,
    `<path ${move("turn-right", TURN_STARTS_AT)} d="${RIGHT_FACE}" fill="${RIGHT_SHADE}"`,
  );
  moving = replaceOnce(moving, boxes, `${pulses}${boxes}`);
  for (const { x, colour, litAt } of STATIONS)
    moving = replaceOnce(
      moving,
      `<rect x="${x}" y="48" width="10" height="10" rx="2.5" stroke="${colour}"`,
      `<rect ${move("flash", litAt, `;--for:.6s;--glow:${colour}`)} x="${x}" y="48" width="10" height="10" rx="2.5" stroke="${colour}"`,
    );

  const indent = mark.slice(0, mark.indexOf("<"));
  const fading = `${indent}<g ${move("fade", 0, ";--for:.35s")}>${moving}</g>`;
  return [open, `<style>\n${STYLE}\n</style>`, tile, fading, ...close].join("\n");
}

if (import.meta.main) writeFileSync(ANIMATED, animatedIcon(readFileSync(MASTER, "utf8")));
