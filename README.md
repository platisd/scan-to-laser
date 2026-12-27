# scan-to-laser

Scan. Fit. Cut. 📦

## What?

`scan-to-laser` turns a 3D scan (`.stl`) into a box that fits the shape of your object.
You get one ready-to-cut SVG for your laser cutter.

It runs fully in the browser: **https://platisd.github.io/scan-to-laser/**<br>
Your scan never leaves your computer. There is no server.

![The scan-to-laser page with a scanned chicken](docs/screenshot.png)

The SVG is at real size in millimetres, with three layers, in the order to run them:

| Layer         | Colour | What it is                           |
| ------------- | ------ | ------------------------------------ |
| **Engrave**   | black  | Numbers and lines that help you glue |
| **Cut inner** | blue   | Slots in the base, finger hole       |
| **Cut outer** | red    | The outline of every part (cut last) |

## Why?

Most box makers only give you a rectangle, and you have to measure your object first.<br>
If you already have a 3D scan, the measuring is done. `scan-to-laser` uses it to make a box that follows the object, with up to 16 walls.

## How?

1. Open the page. It starts with a chicken I scanned, so you can play with it right away.
2. Choose your own `.stl` file, or drop it anywhere on the page. Pick **mm** or **inches**.
3. Rotate the scan the way it should lie in the box.
4. Pick how many walls you want. More walls fit tighter, but take longer to glue.
5. Set the thickness of your material and the kerf (how much the laser burns away).
6. Look at **Laser parts**, then click **Download SVG**.
   If a part is too big for your laser, set the size of your laser bed there and turn on **Split parts that are too big**.

**Save project** downloads one `.json` file with your settings and your scan. Open it again with **Load project**.

The page uses fewer walls than you asked for when they would be narrower than `8 mm`, or when more walls do not fit better.<br>
**Follow gentle dents** lets the walls go inwards, unless the corner is too sharp to glue.<br>
If your scan is almost the same on both sides, the box is too. With an odd number of walls, one side gets an extra wall.<br>
Scans can have up to 300,000 triangles. If yours has more, simplify it in your scanner software first.

### Glue the box

If some parts were split, glue those pieces first. Join the edges with the same letter, with all letters facing up.

1. Glue each wall into the slot with the same number. The numbers face the inside of the box.
2. Glue the smaller lid part onto the outline on the bigger one. Both **L** marks face you, on the same side.
3. Turn the lid over and close the box, with the **L** inside, next to wall 1. Do not glue the lid to the box.

### Software

- A recent desktop browser
- `scan-to-laser` code (this [repository](https://github.com/platisd/scan-to-laser))
- [Three.js](https://threejs.org/) to read the scan and show it in 3D

### Hardware

- A 3D scanner, or any `.stl` file
- A laser cutter (e.g. Creality Falcon). The page warns you if a part is too big for the bed, and can split it.
- Thin wood or acrylic (e.g. 3 mm)

## Development

```sh
npm ci
npm run dev       # page at http://127.0.0.1:5173
npm test          # checks for the box shape, parts, and files
npm run test:ui   # checks in a real browser (needs Chrome)
npm run build     # static site in dist/
```

| Where             | What is in it                                  |
| ----------------- | ---------------------------------------------- |
| `src/outline.ts`  | Finds the shape of the box from the scan       |
| `src/boxParts.ts` | Builds the base, walls, and lid                |
| `src/split.ts`    | Splits parts that are too big for the laser    |
| `src/svg.ts`      | Places the parts on a sheet and writes the SVG |
| `src/rulers.ts`   | Adds rulers to the preview of the parts        |
| `src/project.ts`  | Settings, and saving/loading projects          |
| `src/viewer.ts`   | Shows the scan and the box in 3D               |
| `src/main.ts`     | Connects the page controls to everything else  |
| `public`          | The sample chicken                             |
