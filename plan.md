# **Implementation Plan: scan-to-laser**

## **1\. Project Overview & Goals**

Build **scan-to-laser**, a zero-install, browser-based tool that takes a 3D scan (.stl file) and generates a laser-cuttable SVG for a custom-fit box that follows the shape of the scanned object.

This tool is part of a family of open-source browser utilities created for hobby laser cutters:

* \[https\://github.com/platisd/pins-to-laser\](https\://github.com/platisd/pins-to-laser)  
* \[https\://github.com/platisd/card-to-laser\](https\://github.com/platisd/card-to-laser)  
* \[https\://github.com/platisd/face-to-laser\](https\://github.com/platisd/face-to-laser)

**Core Design Philosophy:**

* **Match the existing family:** Keep the tech stack, visual style, and UX consistent with the repos above (clean sidebar controls \+ main live canvas, hosted directly on GitHub Pages).  
* **Simple, readable code:** Use plain HTML, CSS, and Vanilla JavaScript (ES Modules). No build tools, no bundlers, no frameworks (no React/Vue/TypeScript), and no over-engineered design patterns.  
* **Don't reinvent the wheel:** Use Three.js (via CDN) for STL parsing and 3D viewing, and simple plain-JS 2D geometry for outline extraction and SVG string generation.  
* **Self-contained Dev Container:** All development, running, and testing must take place inside a .devcontainer so nothing needs to be installed on the host machine.

---

## **2\. Tech Stack & Constraints**

* **Frontend:** HTML5, CSS3, Vanilla JS (ES Modules).  
* **3D Engine:** Three.js via CDN (STLLoader, OrbitControls).  
* **2D Geometry:** Lightweight custom JS (\~100–250 lines) \+ an offscreen HTML5 \<canvas\> for 2D shadow projection/dent smoothing if needed. No heavy WASM CAD kernels.  
* **Output Format:** 96 DPI SVG built as clean XML strings, with color-coded layers for laser software (e.g., Creality Falcon Design Space, LightBurn).  
* **Offline/Static:** Must work purely client-side with zero backend.  
* **Dev Environment:** VS Code Dev Container (.devcontainer/devcontainer.json) with a lightweight static file server for running and testing ES Modules locally.

---

## **3\. Suggested File Structure**

```
scan-to-laser/
├── .devcontainer/
│   └── devcontainer.json   # Self-contained dev & run environment (port forwarding + static server)
├── index.html              # Main layout: sidebar controls, 3D viewer tab, 2D SVG preview tab
├── style.css               # Clean UI styling matching the *-to-laser tool family
└── js/
    ├── main.js             # State management, UI event wiring, coordinating updates
    ├── viewer.js           # Three.js scene, STLLoader, OrbitControls, 300k tri check, rotation, box wireframe
    ├── sample-stl.js       # Generates a built-in curved 3D sample mesh (e.g., banana shape) in memory
    ├── outline.js          # 2D shadow projection, convex hull, concave dent smoothing, N-side reduction, offsetting
    ├── box-parts.js        # Generates Base, Walls (tabs/inward trim), 2-layer Lid, and inner assembly markings
    ├── svg-export.js       # 2D shelf packing, 120×120 mm bed warnings, 96 DPI SVG string generator & download
    └── project-io.js       # Save/Load all-in-one .json project file (settings + Base64 STL)
```

---

## **4\. Dev Container Setup (.devcontainer/devcontainer.json)**

All development, serving, and testing must happen inside a Dev Container:

* **Base Image:** Use a lightweight official devcontainer image (e.g., \[mcr.microsoft.com/devcontainers/python:3\](https\://mcr.microsoft.com/devcontainers/python:3) or \[mcr.microsoft.com/devcontainers/javascript-node:lts\](https\://mcr.microsoft.com/devcontainers/javascript-node:lts)) so a local static HTTP server is available out of the box (required because browser ES Modules cannot be opened via file://).  
* **Port Forwarding:** Forward port 8000 (or 8080) with a clear label (e.g., "scan-to-laser Local Server") so opening the app in a browser works immediately.  
* **Run Command:** Provide a simple one-line way to run the app inside the container (e.g., python3 \-m http.server 8000) and optionally configure it in postAttachCommand or a VS Code task so the site starts easily.  
* **Editor Convenience:** Include helpful lightweight VS Code extensions if useful (e.g., HTML/CSS/JS formatting), keeping container startup fast.  
* **Zero Host Setup:** Everything needed to edit, serve, and verify the app must live inside this container.

---

## **5\. Detailed Functional Specifications**

### **A. STL Import, Units, & 3D Viewer (viewer.js, sample-stl.js)**

1. **File Input:** Drag-and-drop zone \+ file picker accepting binary and ASCII .stl files.  
2. **Triangle Limit (Hard Cap):**  
   * Immediately check triangle count upon parsing (geometry.attributes.position.count / 3).  
   * **If greater than 300,000 triangles:** Reject the file, do not render it, and display a clear error message asking the user to simplify/decimate the mesh in their scanner software (e.g., Creality Scan) before importing. Do **not** implement client-side mesh decimation.  
3. **Built-in Sample Button:** Provide a **"Load Sample"** button that loads a lightweight, procedurally generated curved 3D shape (such as a curved banana) so users can immediately test both convex and concave modes without uploading a file.  
4. **Unit Selection (mm / inches):**  
   * STLs are unitless. Default to mm.  
   * Provide a mm / inches toggle next to the import control; selecting inches scales all geometry coordinates by 25.4 internally so all downstream math stays in millimeters.  
5. **Initial Positioning:**  
   * Preserve the STL's default orientation on import.  
   * Translate the mesh so its bounding box is centered at X \= 0, Y \= 0 and its lowest vertex sits at Z \= 0 (resting on the floor plane).  
6. **Rotation Controls:**  
   * Quick **90° rotation buttons** for X, Y, and Z axes.  
   * Fine-tuning **sliders (0°–360°)** for X, Y, and Z axes (with a Reset button).  
   * After any rotation, re-center XY and re-seat minZ \= 0, then live-update the 2D outline and the 3D box preview.  
7. **Live 3D Box Preview:**  
   * Render the generated custom box shape (extruded 2D inner footprint \+ height) as a semi-transparent wireframe/ghost overlay around the 3D model so the user can visually confirm clearance and fit.

---

### **B. 2D Footprint, Shape Tightness & Concave Handling (outline.js)**

The box's 2D cross-section is derived from the **2D XY shadow (projection)** of all rotated vertices, while box height is (maxZ \- minZ) \+ zTolerance.

1. **User Controls:**  
   * **Number of Sides:** Slider from **4 to 16**.  
   * **Quick Presets:**  
     * Basic Box (4 sides)  
     * Medium Fit (8 sides)  
     * Tight Fit (12–16 sides)  
   * **Allow Dents (Concave):** Toggle (On / Off).  
   * **Tolerances:** XY Tolerance (mm, default 2.0) and Z Tolerance (mm, default 2.0).  
2. **4-Side Mode (Clean Rectangle):**  
   * Always compute the **minimum-area 90° oriented bounding rectangle** (rotating calipers on the convex hull) around the 2D shadow. This produces a clean, easy-to-assemble 90° rectangular box that still aligns neatly with tilted objects.  
3. **5–16 Side Mode — Convex ("Rubber Band"):**  
   * Compute the 2D convex hull of the projected (X, Y) vertices (round/quantize points to \~0.5 mm first for speed).  
   * **Outward-Extending Simplification:** To reduce the hull down to \$N\$ sides *without* cutting into the object, iteratively remove the edge whose removal adds the least extra area by **extending its two neighboring edges outward until they intersect**. Never cut corners inward—this mathematically guarantees the object stays inside the box.  
4. **5–16 Side Mode — Concave ("Allow Dents" ON):**  
   * Goal: Allow gentle inward curves (e.g., a banana, mouse, or curved tool) while preventing impossible-to-cut sharp crevices.  
   * **Recommended Simple Approach:**  
     * Project all rotated triangles/vertices onto a hidden 2D offscreen canvas/bitmap at \~0.5 mm/pixel resolution to capture the true 2D shadow (including dents).  
     * Perform a **morphological closing** (dilate then erode with a \~20–30 mm diameter circle—like rolling a coin around the outside). This bridges narrow/noisy crevices while preserving smooth, gentle dents.  
     * Extract the outer contour (e.g., marching squares / boundary trace) and simplify to \$N\$ sides while ensuring all original object points remain inside the polygon.  
   * **Automatic Safety Fallback:**  
     * Check every inward (reflex) corner and every edge length.  
     * If an inward corner is sharper than **\~110°** (i.e., outside angle less than 110°, where walls would heavily collide) **OR** if a wall segment is shorter than **15 mm** (too narrow for a tab), automatically bridge/flatten that dent (locally falling back toward the convex hull).  
     * If the shape cannot safely hold any dents, fall back cleanly to the convex ("rubber band") outline and optionally show a subtle status note.  
5. **Apply XY Tolerance:**  
   * Offset every polygon edge outward along its normal by xyTolerance (handling miter intersections cleanly).

---

### **C. Laser-Cut Parts Generation (box-parts.js)**

**Material Inputs:**

* Material Thickness (mm, default 3.0)  
* Kerf (mm, default 0.15 — laser cut width compensation so tabs fit snugly in slots)

**Parts to Generate:**

1. **Base Plate:**  
   * Outer shape \= inner polygon offset outward by materialThickness \+ 2.5 mm (lip margin so slots don't tear through the edge).  
   * Along each of the \$N\$ edges, cut rectangular **slots** (width \= tab width minus kerf, depth \= materialThickness minus kerf) positioned right outside the inner polygon line.  
2. **Walls (1 to N):**  
   * **No wall-to-wall finger joints:** Because polygon corners have arbitrary non-90° angles, walls do **not** interlock with each other. They plug into the base via bottom tabs and are glued.  
   * **Wall Dimensions:**  
     * Base width \= exact length of inner edge \$i\$.  
     * Height \= boxHeight \+ materialThickness (for bottom tabs).  
     * Bottom edge has **1 to 3 tabs** depending on wall width (e.g., 1 tab if less than 40 mm, 2 tabs if 40–90 mm, 3 tabs if greater than 90 mm), centered cleanly along the edge.  
   * **Corner Geometry:**  
     * At **outward (convex) corners:** Inside edges meet cleanly (a small V-gap on the outside is expected and glued).  
     * At **inward (concave) corners:** Adjacent walls would physically collide on the outside because of material thickness. Automatically trim/shorten the affected end of each wall by materialThickness \* tan((180° \- cornerAngle) / 2\) (plus \~0.2 mm clearance) so the walls seat cleanly without crashing.  
3. **Two-Layer Removable Plug Lid:**  
   * The user glues the **Lid Plug** to the bottom of the **Lid Top** to create one solid removable lid (never glued to the box).  
   * **Lid Top:** Same outer polygon as the Base.  
     * *User Checkbox 1 — Overhang Rim:* If enabled, offset the Lid Top outward by an extra 4 mm so fingers can grip the edge easily.  
     * *User Checkbox 2 — Finger Hole Cutout:* If enabled, cut a centered circular finger hole (e.g., 18–20 mm diameter) in the Lid Top so the user can lift it straight up.  
   * **Lid Plug:** The inner polygon shrunk inward by 0.3–0.4 mm (clearance) so it drops loosely inside the walls and prevents the lid from sliding sideways.  
4. **Assembly Numbering (Engraved Layer):**  
   * **Base:** Engrave 1, 2, 3... on the top (inner) face right next to each corresponding slot.  
   * **Walls:** Engrave the matching number (1, 2, 3...) near the bottom tabs, along with a small downward arrow (↓) pointing to the tabs. Display a clear tip in the UI: *"Glue every wall with the number facing INSIDE."*  
   * **Lid Plug:** Engrave a small 1 along Edge 1 so the user immediately knows which orientation drops into asymmetric boxes.

---

### **D. 2D Packing, 120×120 mm Warnings, & SVG Export (svg-export.js)**

1. **2D Layout / Packing:**  
   * Arrange all parts (Base, Lid Top, Lid Plug, Walls 1..N) cleanly using simple row/shelf packing with a 3 mm gap between parts so nothing overlaps.  
   * Display the packed layout in a **2D SVG Preview** tab/view along with total sheet dimensions (W × H mm).  
2. **120×120 mm Bed Size Warnings (Two-Tier):**  
   * Check both the **individual part bounding boxes** and the **total packed sheet size** against 120 × 120 mm (typical compact galvo/hobby bed size):  
     * **Red Warning (Blocking/Critical):** Shown if *any single part* (e.g., Base or Lid Top) exceeds 120 × 120 mm (cannot be cut as one piece on a 120×120 mm bed).  
     * **Yellow Warning (Informational):** Shown if all individual parts fit within 120 × 120 mm, *but* the total packed sheet exceeds 120 × 120 mm (let the user know they can simply split the parts into multiple cut batches in their laser software).  
3. **SVG Export Specification:**  
   * **Resolution:** 96 DPI (width="\<W\>mm" height="\<H\>mm" viewBox="0 0 \<W\> \<H\>" using millimeter units directly in viewBox so 1 unit \= 1 mm, which imports at exact physical scale in Creality Falcon Design Space, LightBurn, and Inkscape).  
   * **Color-Coded Layers (grouped cleanly with \<g id="..."\>):**  
     * **Cut Layer (\#FF0000 Red):** fill="none" stroke="\#FF0000" stroke-width="0.1" (all outer perimeters, slots, tabs, finger hole).  
     * **Engrave Layer (\#0000FF Blue):** fill="none" stroke="\#0000FF" stroke-width="0.15" (numbers and ↓ arrows — use simple stroke-based/vector-friendly glyph paths or clean SVG \<text\> with \#0000FF fill/stroke so laser software recognizes it as an engrave layer).

---

### **E. Save & Load Unfinished Work (project-io.js)**

* Provide **Save Project (.json)** and **Load Project (.json)** buttons.  
* **All-in-One Format:** Store everything in a single .json file:  
  * Version tag (e.g., formatVersion: 1)  
  * All UI parameters (units, X/Y/Z rotations, sides, concave toggle, XY/Z tolerances, material thickness, kerf, lid rim/finger-hole toggles)  
  * Original filename and the **complete STL binary data** (Base64-encoded).  
* On Load: Decode the Base64 STL back into an ArrayBuffer, restore all UI inputs, reload the Three.js mesh, and trigger a full recalculation of the 3D wireframe and 2D SVG parts.

---

## **6\. UI / UX Layout**

Keep the interface clean, immediate, and consistent with pins-to-laser / card-to-laser / face-to-laser:

* **Left Sidebar (Controls, grouped in collapsible or clean cards):**  
  * **1\. Import 3D Scan:** Drop zone, "Load Sample" button, mm / inches toggle, triangle count readout.  
  * **2\. Orientation:** 90° X/Y/Z buttons \+ fine rotation sliders \+ Reset.  
  * **3\. Box Fit & Shape:** Presets (Basic 4, Medium 8, Tight 12–16), Sides slider (4–16), Allow Dents (Concave) toggle, XY & Z Tolerance inputs.  
  * **4\. Material & Lid:** Material thickness, Kerf, Lid Grip checkboxes (Overhang Rim, Finger Hole).  
  * **5\. Project & Export:** Save Project (.json), Load Project (.json), and primary **Download SVG** button.  
* **Main Area (Two Tabs or Split View):**  
  * **3D Preview Tab:** Interactive Three.js canvas showing the STL mesh \+ translucent box wireframe \+ subtle floor grid.  
  * **2D Laser Parts Tab:** Live zoomable/pannable SVG preview of all packed parts, total sheet size readout, assembly reminder (*"Glue walls with numbers facing IN"*), and the Yellow/Red 120×120 mm bed warnings.

---

## **7\. Recommended Build Order & Milestones**

1. **Milestone 1 — Dev Container, Skeleton, & 3D Viewer:** Create .devcontainer/devcontainer.json (with port forwarding and local static server so all development and running happens inside the container), set up index.html, style.css, Three.js scene (OrbitControls \+ STLLoader), 300k triangle rejection, built-in banana sample mesh, mm/inches scaling, auto-grounding (Z=0), and rotation controls.  
2. **Milestone 2 — 2D Footprint & Live Box Wireframe:** Implement outline.js (4-side oriented bounding box, 5–16 side outward-extending convex reduction, concave raster-closing \+ 110°/15 mm safety fallback, XY tolerance offset) and render the live 3D box preview around the mesh.  
3. **Milestone 3 — Laser Parts, Lid, & Numbering:** Implement box-parts.js (Base with kerf-adjusted slots, Walls with bottom tabs and concave-corner trimming, 2-layer Lid with rim/finger-hole options, and \#0000FF inner assembly numbers \+ arrows).  
4. **Milestone 4 — Packing, Warnings, SVG Export, & Save/Load:** Implement svg-export.js (2D shelf packing, 2D preview tab, two-tier 120×120 mm warnings, 96 DPI SVG export) and project-io.js (all-in-one .json Save/Load with embedded Base64 STL).