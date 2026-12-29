# Thurcast logo

Thurcast's logo, one of a family the Thurbeen projects share. The rules for using it are in the [Thurbeen brand guide](https://github.com/Thurbeen/thurbeen.github.io/blob/main/brand/README.md).

| File | What it is |
| --- | --- |
| `mark-light.svg`, `mark-dark.svg` | The mark alone, still. |
| `mark-animated-light.svg`, `mark-animated-dark.svg` | The mark alone, moving. |
| `logo-light.svg`, `logo-dark.svg` | The mark with the name, still. |
| `logo-animated-light.svg`, `logo-animated-dark.svg` | The mark with the name, moving. |
| `mark-mono.svg` | The mark in one colour. |
| `icon.svg` | The mark on its ink plate. |
| `icon.png` | The same icon as a PNG, 256 × 256. |

`-light` is for a light ground and `-dark` for a dark one. A moving file loops every 6 s with CSS inside the SVG and stays still for a reader who asked for reduced motion. No file loads anything from outside itself.

The desktop app and the dashboard do not use these files yet. They still build from `brand/icon.svg`, `brand/icon-small.svg` and `brand/icon-animated.svg`, the earlier icon, until they are moved over. `brand/family/icon.svg` is a different drawing from `brand/icon.svg`.

`dashboard/test/brand-family.test.ts` checks the files in this folder.
