// Shows the scan and the space inside the box in 3D.

import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Point } from "./outline";
import type { Rotation, Unit } from "./project";

export const MAX_TRIANGLES = 300000;

export interface PlacedScan {
  positions: ArrayLike<number>;
  size: THREE.Vector3;
}

export class ScanViewer {
  private loader = new STLLoader();
  private rawGeometry: THREE.BufferGeometry | null = null;
  private mesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material> | null = null;
  private boxGroup = new THREE.Group();
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(45, 1, 0.5, 5000);
  private renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  private controls: OrbitControls;

  constructor(private container: HTMLElement) {
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(140, -160, 120);

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.55));
    const dir1 = new THREE.DirectionalLight(0xffffff, 0.85);
    dir1.position.set(120, -100, 200);
    this.scene.add(dir1);
    const dir2 = new THREE.DirectionalLight(0xffffff, 0.35);
    dir2.position.set(-150, 120, 80);
    this.scene.add(dir2);

    const grid = new THREE.GridHelper(300, 30, 0x8a8178, 0x8a8178);
    grid.material.transparent = true;
    grid.material.opacity = 0.3;
    grid.rotation.x = Math.PI / 2;
    this.scene.add(grid);

    const bedGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(120, 120));
    const bedMat = new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.45 });
    const bedOutline = new THREE.LineSegments(bedGeo, bedMat);
    bedOutline.position.z = 0.05;
    this.scene.add(bedOutline);

    this.scene.add(this.boxGroup);

    new ResizeObserver(() => this.resize()).observe(this.container);
    this.animate();
  }

  private resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private animate() {
    requestAnimationFrame(() => this.animate());
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  load(stl: ArrayBuffer): number {
    const geometry = this.loader.parse(stl);
    const pos = geometry.attributes.position;
    if (!pos || pos.count < 3) {
      throw new Error('This STL file appears to be empty or invalid.');
    }

    const triCount = Math.floor(pos.count / 3);
    if (triCount > MAX_TRIANGLES) {
      geometry.dispose();
      throw new Error(
        `This STL has ${triCount.toLocaleString()} triangles, which exceeds the ${MAX_TRIANGLES.toLocaleString()}-triangle limit. ` +
        `Please simplify/decimate the mesh in your scanner software (e.g., Creality Scan) before importing.`
      );
    }

    if (this.rawGeometry) this.rawGeometry.dispose();
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh.material.dispose();
    }

    geometry.computeVertexNormals();
    this.rawGeometry = geometry;

    const mat = new THREE.MeshStandardMaterial({
      color: 0xe0a030,
      roughness: 0.45,
      metalness: 0.1
    });
    this.mesh = new THREE.Mesh(geometry.clone(), mat);
    this.scene.add(this.mesh);

    return triCount;
  }

  place(rotation: Rotation, unit: Unit): PlacedScan | null {
    if (!this.rawGeometry || !this.mesh) return null;

    const geom = this.rawGeometry.clone();
    if (unit === "in") geom.scale(25.4, 25.4, 25.4);

    const euler = new THREE.Euler(
      THREE.MathUtils.degToRad(rotation.x),
      THREE.MathUtils.degToRad(rotation.y),
      THREE.MathUtils.degToRad(rotation.z),
      'XYZ'
    );
    const rotMat = new THREE.Matrix4().makeRotationFromEuler(euler);
    geom.applyMatrix4(rotMat);

    geom.computeBoundingBox();
    const bb = geom.boundingBox!;
    const cx = (bb.min.x + bb.max.x) / 2;
    const cy = (bb.min.y + bb.max.y) / 2;
    const minZ = bb.min.z;

    geom.translate(-cx, -cy, -minZ);
    geom.computeVertexNormals();

    this.mesh.geometry.dispose();
    this.mesh.geometry = geom;

    return {
      positions: geom.attributes.position.array,
      size: bb.getSize(new THREE.Vector3()),
    };
  }

  fitCamera(size: THREE.Vector3) {
    const maxDim = Math.max(size.x, size.y, size.z, 30);
    const dist = maxDim * 2.1;
    this.camera.position.set(dist * 0.75, -dist * 0.85, dist * 0.65);
    this.controls.target.set(0, 0, size.z / 2);
    this.controls.update();
  }

  showBox(innerPolygon: Point[], spaceInside: number) {
    for (const child of this.boxGroup.children as THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]) {
      child.geometry.dispose();
      child.material.dispose();
    }
    this.boxGroup.clear();

    const shape = new THREE.Shape();
    shape.moveTo(innerPolygon[0].x, innerPolygon[0].y);
    for (let i = 1; i < innerPolygon.length; i++) {
      shape.lineTo(innerPolygon[i].x, innerPolygon[i].y);
    }
    shape.closePath();

    const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
      depth: spaceInside,
      bevelEnabled: false
    });

    const ghostMat = new THREE.MeshBasicMaterial({
      color: 0x1e6fd9,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.boxGroup.add(new THREE.Mesh(extrudeGeo, ghostMat));

    const edgesGeo = new THREE.EdgesGeometry(extrudeGeo, 5);
    const edgesMat = new THREE.LineBasicMaterial({
      color: 0x1e6fd9,
      transparent: true,
      opacity: 0.9
    });
    this.boxGroup.add(new THREE.LineSegments(edgesGeo, edgesMat));
  }
}
