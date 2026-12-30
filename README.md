# scan-to-laser

Scan. Fit. Cut. 📦

## What?

`scan-to-laser` turns a 3D scan (`.stl`) into a box that fits the shape of your object.
You get one ready-to-cut SVG for your laser cutter.

It runs fully in the browser: **https://platisd.github.io/scan-to-laser/**<br>
Your scan never leaves your computer. There is no "backend" server.

![The scan-to-laser page with a scanned chicken](docs/screenshot.png)

The SVG is at real size in millimetres, with these layers, in the order to run them:

| Layer         | Colour | What it is                           |
| ------------- | ------ | ------------------------------------ |
| **Engrave**   | black  | Numbers and lines that help you glue |
| **Cut inner** | blue   | Finger hole, cuts that let wood bend |
| **Cut outer** | red    | The outline of every part            |
| **Cut rim**   | green  | The gluing rim, if on (cut last)     |

## Why?

Most box makers only give you a rectangle, and you have to measure your object first.<br>
If you already have a 3D scan, the measuring is done. `scan-to-laser` uses it to make a box that follows the object, with up to 16 walls.

## How?

1. Open the page. It starts with a chicken I scanned, so you can play with it right away.
2. Choose your own `.stl` file, or drop it anywhere on the page. Pick **mm** or **inches**.
3. Rotate the scan the way it should lie in the box.
4. Pick how many walls you want. More walls fit tighter, but take longer to glue.
5. Set the thickness of your material and the kerf (how much the laser burns away).
6. **Finger joints on sharp corners** is on by default. Walls lock into each other where the box turns by `60°` to `120°`.
7. **Bend gentle corners** is off by default. It is for plywood: walls that turn by less than `60°` are cut as one long wall that bends.
   Cut the test piece from the page first.
   The **gluing rim** is optional. It adds a thin ring around the lid, to hold the walls while the glue dries.
8. Look at **Laser parts**, then click **Download SVG**.
   If a part is too big for your laser, set the size of your laser bed there and turn on **Split parts that are too big**.

**Save project** downloads one `.json` file with your settings and your scan. Open it again with **Load project**.

The page uses fewer walls than you asked for when they would be narrower than `8 mm`, or when more walls do not fit better.<br>
**Follow gentle dents** lets the walls go inwards, unless the corner is too sharp to glue.<br>
If your scan is almost the same on both sides, the box is too. With an odd number of walls, one side gets an extra wall.<br>
Scans can have up to 300,000 triangles. If yours has more, simplify it in your scanner software first.

### Glue the box

If some parts were split, glue those pieces first. Join the edges with the same letter, with all letters facing up.

1. Glue each wall into the slot with the same number. The numbers face the inside of the box. Bend long walls slowly, with the numbers inside. Glue walls with finger joints together first, then into the base.
   If you cut the gluing rim, slide it over the walls, near the top, with the side that faced the laser down. Do not glue it. Lift it off when the glue is dry.
2. Glue the smaller lid part onto the outline on the bigger one. Both **L** marks face you, on the same side.
3. Turn the lid over and close the box, with the **L** inside, next to wall 1. Do not glue the lid to the box.

### Software

- A recent desktop browser
- `scan-to-laser` code (this [repository](https://github.com/platisd/scan-to-laser))
- [Three.js](https://threejs.org/) to read the scan and show it in 3D

### Hardware

- A 3D scanner, or any `.stl` file.
  - I use the [Creality Raptor Pro Max]
    for my designs, including the sample 🐔 STL. Raptor Pro Max is very powerful and relatively easy to use without prior experience.
- A laser cutter (e.g. [Creality Falcon T1C]). The page warns you if a part is too big for the bed, and can split it.
- Thin wood or acrylic

[Creality Raptor Pro Max]: https://store.creality.com/products/creality-raptor-pro-max-3d-scanner?utm_source=ND&utm_medium=PR
[Creality Falcon T1C]: https://www.crealityfalcon.com/products/creality-falcon-t1c-5-5w-ir-15w-diode-compact-dual-laser?utm_source=eco&utm_medium=pr&utm_campaign=sylvia

## Development

```sh
npm ci
npm run dev       # page at http://127.0.0.1:5173
npm test          # checks for the box shape, parts, and files
npm run test:ui   # checks in a real browser (needs Chrome)
npm run build     # static site in dist/
```
