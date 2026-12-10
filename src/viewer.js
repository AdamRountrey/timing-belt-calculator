import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MIN_PITCH_CLEARANCE } from './solver.js';
import { fullTeethInMesh } from './force-limit.js';
import { convertTorque, TORQUE_UNITS } from './torque-units.js';

const TAU = Math.PI * 2;
const PITCH = 5;
const BELT_WIDTH = 15;

function releaseTree(root) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    for (const material of [].concat(object.material || [])) {
      materials.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    }
  });
  geometries.forEach((geometry) => geometry.dispose());
  textures.forEach((texture) => texture.dispose());
  materials.forEach((material) => material.dispose());
}

function circleHole(radius, x = 0, y = 0, sides = 64) {
  const path = new THREE.Path();
  for (let i = 0; i <= sides; i++) {
    const angle = -i * TAU / sides + Math.PI / 6;
    const px = x + Math.cos(angle) * radius;
    const py = y + Math.sin(angle) * radius;
    if (i === 0) path.moveTo(px, py); else path.lineTo(px, py);
  }
  return path;
}

function ring(outer, inner, depth, material, z) {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outer, 0, TAU, false);
  shape.holes.push(circleHole(inner));
  const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: false, curveSegments: 64,
  }), material);
  mesh.position.z = z;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function makePulley(teeth, accent) {
  const radius = teeth * PITCH / TAU;
  const group = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0xc4cbd1, metalness: 0.72, roughness: 0.3 });
  const edge = new THREE.MeshStandardMaterial({ color: 0x63727f, metalness: 0.7, roughness: 0.38 });
  const colored = new THREE.MeshStandardMaterial({ color: accent, metalness: 0.53, roughness: 0.28 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x263440, metalness: 0.6, roughness: 0.36 });
  const shape = new THREE.Shape();
  const floor = Math.max(7.6, radius - 2.35);
  const tip = Math.max(floor + 0.45, radius - 0.5715);
  const samples = teeth * 10;
  for (let i = 0; i <= samples; i++) {
    const angle = i * TAU / samples;
    const wave = Math.pow((1 + Math.cos(angle * teeth)) / 2, 0.7);
    const r = floor + (tip - floor) * wave;
    if (i === 0) shape.moveTo(r, 0); else shape.lineTo(r * Math.cos(angle), r * Math.sin(angle));
  }
  shape.holes.push(circleHole(7.33, 0, 0, 6));
  const holeOrbit = radius * 0.58;
  const holeRadius = Math.min(radius * 0.17, holeOrbit - 9.2);
  if (holeRadius > 1.4) {
    for (let i = 0; i < 6; i++) {
      const angle = i * TAU / 6;
      shape.holes.push(circleHole(holeRadius, holeOrbit * Math.cos(angle), holeOrbit * Math.sin(angle), 32));
    }
  }
  const body = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, {
    depth: BELT_WIDTH, bevelEnabled: true, bevelSize: 0.15, bevelThickness: 0.15,
    bevelSegments: 1, curveSegments: 32,
  }), [metal, edge]);
  body.position.z = -BELT_WIDTH / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);
  const flangeInner = Math.max(7.5, radius - 3);
  group.add(ring(radius + 1.4, flangeInner, 1.05, metal, 7.7));
  group.add(ring(radius + 1.4, flangeInner, 1.05, edge, -8.75));
  group.add(ring(radius + 0.7, Math.max(flangeInner, radius - 0.35), 0.22, colored, 8.77));
  if (radius > 12) group.add(ring(Math.min(radius - 3, 10.3), 7.35, 1.3, dark, 7.6));
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(7.23, 7.23, 36, 6), metal);
  shaft.rotation.x = Math.PI / 2;
  shaft.rotation.y = Math.PI / 6;
  shaft.castShadow = true;
  group.add(shaft);
  const inset = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 0.18, 24), dark);
  inset.rotation.x = Math.PI / 2;
  inset.position.z = 18.13;
  group.add(inset);
  // A small face marker makes rotation legible without changing the geometry.
  const marker = new THREE.Mesh(new THREE.SphereGeometry(0.9, 12, 8), colored);
  marker.position.set(0, radius - 1.45, 9.1);
  marker.scale.z = 0.2;
  group.add(marker);
  return group;
}

/** Exact external-tangent pitch path, ordered clockwise from the driver upper contact. */
function makePath(r1, r2, center) {
  const nx = (r1 - r2) / center;
  const theta = Math.acos(THREE.MathUtils.clamp(nx, -1, 1));
  const ny = Math.sin(theta);
  const straight = Math.sqrt(center * center - (r2 - r1) ** 2);
  const rightArc = 2 * theta * r2;
  const leftArc = (TAU - 2 * theta) * r1;
  const total = 2 * straight + rightArc + leftArc;
  const x1 = -center / 2;
  const x2 = center / 2;
  function at(distance) {
    let s = ((distance % total) + total) % total;
    if (s < straight) {
      const t = s / straight;
      return { x: x1 + r1 * nx + t * (center + (r2 - r1) * nx), y: r1 * ny + t * (r2 - r1) * ny, nx, ny, tx: ny, ty: -nx };
    }
    s -= straight;
    if (s < rightArc) {
      const angle = theta - s / r2;
      const ax = Math.cos(angle), ay = Math.sin(angle);
      return { x: x2 + r2 * ax, y: r2 * ay, nx: ax, ny: ay, tx: ay, ty: -ax };
    }
    s -= rightArc;
    if (s < straight) {
      const t = s / straight;
      return { x: x2 + r2 * nx - t * (center + (r2 - r1) * nx), y: -r2 * ny + t * (r2 - r1) * ny, nx, ny: -ny, tx: -ny, ty: -nx };
    }
    s -= straight;
    const angle = -theta - s / r1;
    const ax = Math.cos(angle), ay = Math.sin(angle);
    return { x: x1 + r1 * ax, y: r1 * ay, nx: ax, ny: ay, tx: ay, ty: -ax };
  }
  const distances = [];
  let start = 0;
  for (const [length, segments] of [[straight, 8], [rightArc, Math.max(48, Math.ceil(rightArc / 2))], [straight, 8], [leftArc, Math.max(48, Math.ceil(leftArc / 2))]]) {
    for (let i = 0; i < segments; i++) distances.push(start + length * i / segments);
    start += length;
  }
  return { at, total, distances };
}

function beltRibbon(path) {
  const vertices = [];
  const indices = [];
  const n = path.distances.length;
  for (const s of path.distances) {
    const p = path.at(s);
    for (const [offset, z] of [[0.15, 7.5], [1.85, 7.5], [0.15, -7.5], [1.85, -7.5]]) {
      vertices.push(p.x + p.nx * offset, p.y + p.ny * offset, z);
    }
  }
  for (let i = 0; i < n; i++) {
    const a = i * 4, b = ((i + 1) % n) * 4;
    indices.push(a, b, a + 1, b, b + 1, a + 1);
    indices.push(a + 2, a + 3, b + 2, b + 2, a + 3, b + 3);
    indices.push(a, a + 2, b, b, a + 2, b + 2);
    indices.push(a + 1, b + 1, a + 3, b + 1, b + 3, a + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x222d35, metalness: 0.03, roughness: 0.88, side: THREE.DoubleSide }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function labelSprite(text, color = '#4d6072') {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  context.font = '500 48px system-ui, sans-serif';
  const textWidth = context.measureText(text).width;
  canvas.width = Math.ceil(textWidth + 40);
  canvas.height = 96;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.font = '500 48px system-ui, sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = 'rgba(247,249,251,0.95)';
  context.beginPath();
  context.roundRect(0, 4, canvas.width, 88, 16);
  context.fill();
  context.fillStyle = color;
  context.fillText(text, canvas.width / 2, 48);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, depthWrite: false, transparent: true, toneMapped: false }));
  sprite.renderOrder = 10;
  sprite.userData.labelAspect = canvas.width / canvas.height;
  // The texture's 48 px font occupies half its height. A 26 px sprite gives 13 px text.
  sprite.userData.screenHeight = 26;
  return sprite;
}

// Teaching marks sit in the drive plane and render over the schematic hardware.
// Their strokes and text use screen-space sizes so zoom does not make them unreadable.
function teachingMaterial(color, opacity = 1) {
  return new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity,
    depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
}

function teachingLine(from, to, color, widthPx = 2) {
  const direction = new THREE.Vector3().subVectors(to, from);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 1, 8), teachingMaterial(color));
  mesh.position.copy(from).add(to).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.clone().normalize());
  mesh.scale.y = direction.length();
  mesh.userData.teachingStroke = widthPx;
  mesh.renderOrder = 21;
  return mesh;
}

function teachingArc(x, radius, start, sweep, color, widthPx = 2.5) {
  const segments = Math.max(24, Math.ceil(Math.abs(sweep) * 24));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((segments + 1) * 6), 3));
  const indices = [];
  for (let i = 0; i < segments; i++) indices.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  geometry.setIndex(indices);
  const mesh = new THREE.Mesh(geometry, teachingMaterial(color));
  mesh.userData.teachingArc = { x, radius, start, sweep, segments, widthPx };
  mesh.renderOrder = 22;
  mesh.frustumCulled = false;
  return mesh;
}

function teachingPoint(position, color, diameterPx = 7) {
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(1, 20), teachingMaterial(color));
  mesh.position.copy(position);
  mesh.userData.teachingPoint = diameterPx;
  mesh.renderOrder = 24;
  return mesh;
}

function teachingArrow(start, direction, color, { worldLength, pixelLength = 65 } = {}) {
  const group = new THREE.Group();
  group.position.copy(start);
  group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.clone().normalize());
  const material = teachingMaterial(color);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 1, 8), material);
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1, 16), material);
  shaft.renderOrder = 23;
  head.renderOrder = 24;
  group.add(shaft, head);
  group.userData.teachingArrow = { worldLength, pixelLength, shaft, head };
  return group;
}

function teachingGeometry(driver, driven, center) {
  const r1 = driver * PITCH / TAU, r2 = driven * PITCH / TAU;
  const theta = Math.acos(THREE.MathUtils.clamp((r1 - r2) / center, -1, 1));
  const smallIsDriver = r1 <= r2;
  const smallTeeth = smallIsDriver ? driver : driven;
  const wrap = smallIsDriver ? TAU - 2 * theta : 2 * theta;
  const engaged = smallTeeth * wrap / TAU;
  return { r1, r2, theta, nx: Math.cos(theta), ny: Math.sin(theta),
    straight: Math.sqrt(center ** 2 - (r2 - r1) ** 2), smallIsDriver, smallTeeth,
    smallRadius: Math.min(r1, r2), smallX: (smallIsDriver ? -1 : 1) * center / 2,
    arcStart: smallIsDriver ? theta : -theta, wrap, wrapDeg: wrap * 180 / Math.PI,
    engaged, wholeTeeth: fullTeethInMesh(engaged) };
}

export class DriveViewer {
  constructor(container) {
    this.container = container;
    this.animating = false;
    this.dimensionsVisible = true;
    this.explanationMode = 'off';
    this.load = null;
    this.explanationGroup = null;
    this.explanationLabels = [];
    this.explanationLayout = null;
    this.view = 'perspective';
    this.phase = 0;
    this.lastTime = 0;
    this.disposed = false;
    this.ready = false;
    this.scratch = new THREE.Object3D();
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-250, 250, 180, -180, 0.1, 10000);
    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    } catch {
      const fallback = document.createElement('div');
      fallback.className = 'viewer-fallback';
      fallback.style.cssText = 'display:grid;place-content:center;text-align:center;height:100%;padding:2rem;color:#536273';
      fallback.textContent = 'The 3D preview needs WebGL. Your belt calculations still work. Try a browser with hardware acceleration enabled.';
      container.append(fallback);
      this.fallback = fallback;
      return;
    }
    this.ready = true;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.3;
    this.renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;touch-action:none;outline:none;';
    this.renderer.domElement.setAttribute('aria-label', 'Interactive 3D belt drive. Drag to orbit, scroll to zoom, and shift-drag to pan.');
    this.renderer.domElement.setAttribute('role', 'img');
    container.append(this.renderer.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.minZoom = 0.35;
    this.controls.maxZoom = 7;
    this.controls.maxPolarAngle = Math.PI * 0.95;
    this.onControlsChange = () => this.updateLabelScale();
    this.controls.addEventListener('change', this.onControlsChange);
    this.scene.add(new THREE.HemisphereLight(0xe4efff, 0x788b9d, 2.4));
    const key = new THREE.DirectionalLight(0xfff3e5, 3.7);
    key.position.set(-120, 150, 300);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.3;
    this.keyLight = key;
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xd1e5ff, 2.1);
    fill.position.set(220, -100, 100);
    this.scene.add(fill);
    this.model = new THREE.Group();
    this.scene.add(this.model);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.onContextLost = (event) => { event.preventDefault(); this.contextLost = true; };
    this.onContextRestored = () => { this.contextLost = false; };
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored);
    this.frame = this.frame.bind(this);
    this.animationFrame = requestAnimationFrame(this.frame);
    this.resize();
  }

  update({ driver, driven, center, length }) {
    if (!this.ready || this.disposed) return;
    const r1 = Number(driver) * PITCH / TAU;
    const r2 = Number(driven) * PITCH / TAU;
    const minimumCenter = r1 + r2 + MIN_PITCH_CLEARANCE;
    if (![r1, r2, center].every(Number.isFinite) || r1 <= 0 || r2 <= 0 || center < minimumCenter - 8 * Number.EPSILON * minimumCenter) return;
    releaseTree(this.model);
    this.model.clear();
    this.data = { driver, driven, center, length };
    this.radii = [r1, r2];
    this.phase = 0;
    this.driverPulley = makePulley(driver, 0xd97a42);
    this.drivenPulley = makePulley(driven, 0x328bb4);
    this.driverPulley.position.x = -center / 2;
    this.drivenPulley.position.x = center / 2;
    this.model.add(this.driverPulley, this.drivenPulley);
    this.path = makePath(r1, r2, center);
    this.model.add(beltRibbon(this.path));
    const toothCount = Math.max(1, Math.min(10000, Math.round(this.path.total / PITCH)));
    const toothMaterial = new THREE.MeshStandardMaterial({ color: 0x3d4850, roughness: 0.85 });
    this.beltTeeth = new THREE.InstancedMesh(new THREE.BoxGeometry(2.7, 2.1, BELT_WIDTH), toothMaterial, toothCount);
    this.beltTeeth.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.beltTeeth.castShadow = true;
    this.beltTeeth.receiveShadow = true;
    // The instances travel around the whole loop, so use the loop bounds rather than their initial bounds.
    this.beltTeeth.frustumCulled = false;
    this.model.add(this.beltTeeth);
    this.placeBeltTeeth();
    this.dimensions = this.makeDimensions();
    this.dimensions.visible = this.dimensionsVisible && this.explanationMode === 'off';
    this.model.add(this.dimensions);
    this.modelWidth = center + r1 + r2 + 55;
    this.modelHeight = Math.max(r1, r2) * 2 + 90;
    const span = Math.max(this.modelWidth, this.modelHeight);
    const gridSize = Math.ceil(span * 2 / 20) * 20;
    const grid = new THREE.GridHelper(gridSize, Math.min(160, gridSize / 20), 0xbbc9d4, 0xd5dee6);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = -20;
    grid.material.transparent = true;
    grid.material.opacity = 0.4;
    this.model.add(grid);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(gridSize, gridSize), new THREE.ShadowMaterial({ color: 0x516374, opacity: 0.16 }));
    ground.position.z = -19.8;
    ground.receiveShadow = true;
    this.model.add(ground);
    const lightCamera = this.keyLight.shadow.camera;
    Object.assign(lightCamera, { left: -span, right: span, top: span, bottom: -span, far: span * 5 + 500 });
    lightCamera.updateProjectionMatrix();
    this.keyLight.position.set(-span * 0.5, span * 0.8, span * 1.8);
    this.resize();
    if (!this.hasModel) { this.hasModel = true; this.reset(); }
    else this.updateCameraRange();
    this.rebuildExplanation();
  }

  makeDimensions() {
    const group = new THREE.Group();
    const [r1, r2] = this.radii;
    const { center, driver, driven } = this.data;
    const y = -Math.max(r1, r2) - 27;
    const x1 = -center / 2, x2 = center / 2;
    const z = 12;
    const points = [
      x1, -r1 - 5, z, x1, y - 5, z,
      x2, -r2 - 5, z, x2, y - 5, z,
      x1, y, z, x2, y, z,
      x1 - 2.5, y - 3, z, x1 + 2.5, y + 3, z,
      x2 - 2.5, y - 3, z, x2 + 2.5, y + 3, z,
    ];
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    this.dimensionLines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0x8092a3, transparent: true, opacity: 0.8 }));
    group.add(this.dimensionLines);
    const centerLineGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x1, 0, -9.6), new THREE.Vector3(x2, 0, -9.6)]);
    const centerLine = new THREE.Line(centerLineGeometry, new THREE.LineDashedMaterial({ color: 0xaab9c5, dashSize: 3, gapSize: 3 }));
    centerLine.computeLineDistances();
    group.add(centerLine);
    const centerLabel = labelSprite(`${center.toFixed(2)} mm`);
    centerLabel.position.set(0, y, z + 1);
    this.centerLabel = centerLabel;
    this.pulleyLabels = [];
    group.add(centerLabel);
    for (const [teeth, radius, x, color] of [[driver, r1, x1, '#b16637'], [driven, r2, x2, '#337d9d']]) {
      const label = labelSprite(`${teeth}T  ·  Ø${(radius * 2).toFixed(1)}`, color);
      label.position.set(x, radius + 18, 13);
      label.userData.pulleyRadius = radius;
      this.pulleyLabels.push(label);
      group.add(label);
    }
    return group;
  }

  placeBeltTeeth() {
    if (!this.beltTeeth) return;
    const count = this.beltTeeth.count;
    for (let i = 0; i < count; i++) {
      const p = this.path.at(i * this.path.total / count + this.phase * this.radii[0]);
      this.scratch.position.set(p.x - p.nx * 0.9, p.y - p.ny * 0.9, 0);
      this.scratch.rotation.set(0, 0, Math.atan2(p.ty, p.tx));
      this.scratch.updateMatrix();
      this.beltTeeth.setMatrixAt(i, this.scratch.matrix);
    }
    this.beltTeeth.instanceMatrix.needsUpdate = true;
  }

  resize() {
    if (!this.ready || this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height, false);
    const aspect = width / height;
    // Leave room for both axle readouts above and below the drive, including wide viewers.
    const overlayMargin = this.explanationMode === 'speed' ? 1.2 : 1;
    const halfHeight = Math.max((this.modelHeight || 180) / 2, (this.modelWidth || 350) / (2 * aspect)) * 1.12 * overlayMargin;
    this.camera.left = -halfHeight * aspect;
    this.camera.right = halfHeight * aspect;
    this.camera.top = halfHeight;
    this.camera.bottom = -halfHeight;
    this.camera.updateProjectionMatrix();
    this.updateLabelScale();
  }

  updateLabelScale() {
    if (!this.ready || !this.centerLabel || !this.pulleyLabels) return;
    const worldPerPixel = (this.camera.top - this.camera.bottom)
      / (this.camera.zoom * Math.max(1, this.container.clientHeight));
    for (const label of [this.centerLabel, ...this.pulleyLabels]) {
      const height = label.userData.screenHeight * worldPerPixel;
      label.scale.set(height * label.userData.labelAspect, height, 1);
    }
    // Keep labels clear of the actual belt even when a long drive is fit into a small viewport.
    const [r1, r2] = this.radii;
    const y = -Math.max(r1, r2) - Math.max(27, 24 * worldPerPixel);
    this.centerLabel.position.y = y;
    for (const label of this.pulleyLabels) label.position.y = label.userData.pulleyRadius + Math.max(18, 20 * worldPerPixel);
    const x1 = -this.data.center / 2, x2 = this.data.center / 2, z = 12;
    const tickX = Math.max(2.5, 2.5 * worldPerPixel);
    const tickY = Math.max(3, 3 * worldPerPixel);
    const points = this.dimensionLines.geometry.attributes.position;
    points.array.set([
      x1, -r1 - 5, z, x1, y - tickY, z,
      x2, -r2 - 5, z, x2, y - tickY, z,
      x1, y, z, x2, y, z,
      x1 - tickX, y - tickY, z, x1 + tickX, y + tickY, z,
      x2 - tickX, y - tickY, z, x2 + tickX, y + tickY, z,
    ]);
    points.needsUpdate = true;
    this.dimensionLines.geometry.computeBoundingSphere();
    this.updateExplanationScale(worldPerPixel);
  }

  setExplanation(mode) {
    if (!['off', 'geometry', 'engagement', 'force', 'speed'].includes(mode)) return;
    this.explanationMode = mode;
    if (this.dimensions) this.dimensions.visible = this.dimensionsVisible && mode === 'off';
    this.rebuildExplanation();
    this.resize();
  }

  setLoad(loadOrNull) {
    this.load = loadOrNull && ['driver', 'driven'].includes(loadOrNull.reference)
      && Number.isFinite(loadOrNull.forceN) && loadOrNull.forceN >= 0
      && Number.isFinite(loadOrNull.torqueNm) && loadOrNull.torqueNm >= 0
      ? { ...loadOrNull } : null;
    if (this.explanationMode === 'force' || this.explanationMode === 'speed') this.rebuildExplanation();
  }

  getExplanationText() {
    if (!this.data || this.explanationMode === 'off') return '';
    const { driver, driven, center } = this.data;
    const g = teachingGeometry(driver, driven, center);
    if (this.explanationMode === 'geometry') {
      return `Pitch circles set the belt path: two straight tangents plus two wrapped arcs. Driver pitch radius ${g.r1.toFixed(2)} mm; driven pitch radius ${g.r2.toFixed(2)} mm; center distance ${center.toFixed(2)} mm. Each straight tangent is ${g.straight.toFixed(2)} mm long. The highlighted circles are pitch circles, not the outside edges of the flanges.`;
    }
    if (this.explanationMode === 'engagement') {
      const pulley = driver === driven ? 'Both pulleys have equal contact; the driver is highlighted' : `The smaller ${g.smallIsDriver ? 'driver' : 'driven'} pulley is highlighted`;
      return `The smaller pulley usually has less belt contact. ${pulley}. Engaged teeth ≈ ${g.smallTeeth} × ${g.wrapDeg.toFixed(2)}° / 360° = ${g.engaged.toFixed(2)} teeth. The rating rounds down to ${g.wholeTeeth} whole teeth.`;
    }
    if (this.explanationMode === 'speed') {
      const values = this.speedTorqueValues(g);
      const numeric = this.load
        ? ` Shaft torques: driver ${values.driverTorque} ${values.unitLabel}; driven ${values.drivenTorque} ${values.unitLabel}.`
        : ' Enter a shaft torque to show torque values in your chosen units.';
      return `Both shafts rotate in the same direction. Relative to the input, driver speed is 1× and driven speed is ${driver}/${driven} = ${values.speedMultiplier}×. Ideal driver torque is 1× input torque; driven torque is ${driven}/${driver} = ${values.torqueMultiplier}× input torque.${numeric} Torque transfer assumes no losses. Curved arrows show rotation direction, not applied torque. Motion is illustrative, not an RPM reading.`;
    }
    const reference = this.load?.reference || 'driver';
    const radius = reference === 'driver' ? g.r1 : g.r2;
    const sourceUnit = Object.hasOwn(TORQUE_UNITS, this.load?.torqueUnit) ? this.load.torqueUnit : 'nm';
    const normalization = sourceUnit === 'ft-lb' ? 'Converted from ft·lbf to N·m for F = τ / r: ' : '';
    const numeric = this.load
      ? `${normalization}${reference === 'driver' ? 'Driver' : 'Driven'} torque ${this.load.torqueNm.toFixed(3)} N·m ÷ pitch radius ${(radius / 1000).toFixed(5)} m = ${this.load.forceN.toFixed(2)} N.`
      : `Enter a shaft torque to show a numeric force. The driver pitch radius is ${(radius / 1000).toFixed(5)} m.`;
    return `Net tangential force is F = τ / r. ${numeric} It is tight-side minus slack-side tension, not either span’s total tension. The arrow represents an equivalent clockwise tangential force at the pitch radius; its length does not represent magnitude.`;
  }

  rebuildExplanation() {
    if (!this.ready || this.disposed) return;
    if (this.explanationGroup) {
      this.scene.remove(this.explanationGroup);
      releaseTree(this.explanationGroup);
    }
    this.explanationGroup = null;
    this.explanationLabels = [];
    this.explanationLayout = null;
    if (this.data && this.explanationMode !== 'off') {
      const group = new THREE.Group();
      this.explanationGroup = group;
      this.scene.add(group);
      const g = teachingGeometry(this.data.driver, this.data.driven, this.data.center);
      if (this.explanationMode === 'geometry') this.makeGeometryExplanation(group, g);
      if (this.explanationMode === 'engagement') this.makeEngagementExplanation(group, g);
      if (this.explanationMode === 'force') this.makeForceExplanation(group, g);
      if (this.explanationMode === 'speed') this.makeSpeedExplanation(group, g);
      this.updateLabelScale();
    }
    const base = 'Interactive 3D belt drive. Drag to orbit, scroll to zoom, and shift-drag to pan.';
    this.renderer.domElement.setAttribute('aria-label', `${base} ${this.getExplanationText()}`.trim());
  }

  explanationLabel(group, text, color = '#355a68') {
    const label = labelSprite(text, color);
    label.renderOrder = 30;
    this.explanationLabels.push(label);
    group.add(label);
    return label;
  }

  makeGeometryExplanation(group, g) {
    const x1 = -this.data.center / 2, x2 = this.data.center / 2, z = 23;
    const driverColor = 0xc56a32, drivenColor = 0x117f9f, tangentColor = 0x21816c;
    group.add(teachingArc(x1, g.r1, 0, TAU, driverColor), teachingArc(x2, g.r2, 0, TAU, drivenColor));
    const p1 = new THREE.Vector3(x1 + g.r1 * g.nx, g.r1 * g.ny, z);
    const p2 = new THREE.Vector3(x2 + g.r2 * g.nx, g.r2 * g.ny, z);
    group.add(teachingLine(p1, p2, tangentColor, 3));
    const lower1 = new THREE.Vector3(p1.x, -p1.y, z), lower2 = new THREE.Vector3(p2.x, -p2.y, z);
    group.add(teachingLine(lower1, lower2, tangentColor, 1.5));
    for (const p of [p1, p2, lower1, lower2]) group.add(teachingPoint(p, tangentColor));
    const centerLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(x1, 0, z), new THREE.Vector3(x2, 0, z),
    ]), new THREE.LineDashedMaterial({ color: 0x62788c, depthTest: false, depthWrite: false, dashSize: 4, gapSize: 3, toneMapped: false }));
    centerLine.computeLineDistances();
    centerLine.renderOrder = 20;
    centerLine.userData.teachingDashed = true;
    group.add(centerLine);
    group.add(teachingArrow(new THREE.Vector3(x1, 0, z), new THREE.Vector3(0, -1, 0), driverColor, { worldLength: g.r1 }));
    group.add(teachingArrow(new THREE.Vector3(x2, 0, z), new THREE.Vector3(0, -1, 0), drivenColor, { worldLength: g.r2 }));
    const centerLabel = this.explanationLabel(group, `C = ${this.data.center.toFixed(2)} mm`, '#50677a');
    const spanLabel = this.explanationLabel(group, `Straight span ${g.straight.toFixed(2)} mm`, '#216d5e');
    const r1Label = this.explanationLabel(group, `Pitch r₁ ${g.r1.toFixed(2)} mm`, '#a9582d');
    const r2Label = this.explanationLabel(group, `Pitch r₂ ${g.r2.toFixed(2)} mm`, '#126e8b');
    this.explanationLayout = (pixel) => {
      centerLabel.position.set(0, 0, z + 1);
      spanLabel.position.copy(p1).add(p2).multiplyScalar(0.5).add(new THREE.Vector3(g.nx, g.ny, 0).multiplyScalar(20 * pixel));
      r1Label.position.set(x1, -g.r1 - 20 * pixel, z + 1);
      r2Label.position.set(x2, -g.r2 - 20 * pixel, z + 1);
    };
  }

  makeEngagementExplanation(group, g) {
    const green = 0x21816c, z = 23;
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(Math.cos(g.arcStart) * g.smallRadius, Math.sin(g.arcStart) * g.smallRadius);
    shape.absarc(0, 0, g.smallRadius, g.arcStart, g.arcStart + g.wrap, false);
    shape.lineTo(0, 0);
    const sector = new THREE.Mesh(new THREE.ShapeGeometry(shape, 48), teachingMaterial(green, 0.13));
    sector.position.set(g.smallX, 0, z - 1);
    sector.renderOrder = 19;
    group.add(sector, teachingArc(g.smallX, g.smallRadius, g.arcStart, g.wrap, green, 4));
    for (const angle of [g.arcStart, g.arcStart + g.wrap]) {
      const point = new THREE.Vector3(g.smallX + Math.cos(angle) * g.smallRadius, Math.sin(angle) * g.smallRadius, z);
      group.add(teachingLine(new THREE.Vector3(g.smallX, 0, z), point, green, 1.5), teachingPoint(point, green, 8));
    }
    const wrapLabel = this.explanationLabel(group, `${g.wrapDeg.toFixed(1)}° wrap`, '#216d5e');
    const teethLabel = this.explanationLabel(group, `≈ ${g.engaged.toFixed(2)} engaged · ${g.wholeTeeth} whole`, '#216d5e');
    this.explanationLayout = (pixel) => {
      const towardOther = g.smallIsDriver ? 1 : -1;
      wrapLabel.position.set(g.smallX, g.smallRadius + 22 * pixel, z + 1);
      teethLabel.position.set(g.smallX + towardOther * 30 * pixel, -g.smallRadius - 22 * pixel, z + 1);
    };
  }

  makeForceExplanation(group, g) {
    const reference = this.load?.reference || 'driver';
    const isDriver = reference === 'driver';
    const radius = isDriver ? g.r1 : g.r2;
    const x = (isDriver ? -1 : 1) * this.data.center / 2;
    // Draw toward the other shaft so the cue remains in view for either reference pulley.
    // Top/right and bottom/left are both equivalent clockwise tangential-force diagrams.
    const side = isDriver ? 1 : -1, z = 23, color = 0x9b5535, forceColor = 0x7c48a0;
    const contact = new THREE.Vector3(x, side * radius, z);
    group.add(teachingArc(x, radius, 0, TAU, color, 1.5));
    group.add(teachingArrow(new THREE.Vector3(x, 0, z), new THREE.Vector3(0, side, 0), color, { worldLength: radius }));
    group.add(teachingPoint(contact, forceColor), teachingArrow(contact, new THREE.Vector3(side, 0, 0), forceColor));
    const torqueRadius = radius * 0.48;
    const arcStart = Math.PI * 0.8, arcSweep = -Math.PI * 1.3;
    group.add(teachingArc(x, torqueRadius, arcStart, arcSweep, color, 2));
    const endAngle = arcStart + arcSweep;
    const torqueTip = new THREE.Vector3(x + Math.cos(endAngle) * torqueRadius, Math.sin(endAngle) * torqueRadius, z);
    const torqueDirection = new THREE.Vector3(Math.sin(endAngle), -Math.cos(endAngle), 0);
    const torqueArrow = teachingArrow(torqueTip, torqueDirection, color, { pixelLength: 9 });
    group.add(torqueArrow);
    const forceLabel = this.explanationLabel(group, this.load ? `Fnet = ${this.load.forceN.toFixed(2)} N` : 'Fnet = τ / r', '#713d92');
    const radiusLabel = this.explanationLabel(group, `r = ${radius.toFixed(2)} mm`, '#92502f');
    const torqueLabel = this.explanationLabel(group, this.load ? `τ = ${this.load.torqueNm.toFixed(3)} N·m` : 'Shaft torque τ', '#92502f');
    this.explanationLayout = (pixel) => {
      forceLabel.position.set(x + side * 33 * pixel, side * (radius + 21 * pixel), z + 1);
      radiusLabel.position.set(x + side * 40 * pixel, side * radius * 0.28, z + 1);
      torqueLabel.position.set(x, -side * (radius + 21 * pixel), z + 1);
      torqueArrow.position.copy(torqueTip).addScaledVector(torqueDirection, -9 * pixel);
    };
  }

  speedTorqueValues(g) {
    const format = (value) => Number(value.toPrecision(4)).toLocaleString('en-US', { maximumSignificantDigits: 4 });
    const unit = Object.hasOwn(TORQUE_UNITS, this.load?.torqueUnit) ? this.load.torqueUnit : 'nm';
    const shaftTorque = (name, radius) => {
      if (!this.load) return null;
      const given = this.load[`${name}TorqueNm`];
      const nm = Number.isFinite(given) && given >= 0 ? given : this.load.forceN * radius / 1000;
      return format(convertTorque(nm, 'nm', unit));
    };
    return { speedMultiplier: format(this.data.driver / this.data.driven),
      torqueMultiplier: format(this.data.driven / this.data.driver), unitLabel: TORQUE_UNITS[unit].label,
      driverTorque: shaftTorque('driver', g.r1), drivenTorque: shaftTorque('driven', g.r2) };
  }

  makeSpeedExplanation(group, g) {
    const values = this.speedTorqueValues(g);
    const definitions = [
      { role: 'Driver', teeth: this.data.driver, x: -this.data.center / 2, radius: g.r1, color: 0xc56a32, ink: '#a9582d',
        speed: '1', torque: this.load ? `${values.driverTorque} ${values.unitLabel}` : '1× input' },
      { role: 'Driven', teeth: this.data.driven, x: this.data.center / 2, radius: g.r2, color: 0x117f9f, ink: '#126e8b',
        speed: values.speedMultiplier, torque: this.load ? `${values.drivenTorque} ${values.unitLabel}` : `${values.torqueMultiplier}× input` },
    ];
    const cues = definitions.map((shaft) => {
      const cueRadius = shaft.radius * 0.58;
      const start = Math.PI * 0.8, sweep = -Math.PI * 1.3, end = start + sweep;
      const arc = teachingArc(shaft.x, cueRadius, start, sweep, shaft.color, 2.5);
      const tip = new THREE.Vector3(shaft.x + Math.cos(end) * cueRadius, Math.sin(end) * cueRadius, 23);
      const direction = new THREE.Vector3(Math.sin(end), -Math.cos(end), 0);
      const arrow = teachingArrow(tip, direction, shaft.color, { pixelLength: 9 });
      group.add(arc, arrow);
      const speedLabel = this.explanationLabel(group, `${shaft.role} ${shaft.teeth}T · speed ${shaft.speed}×`, shaft.ink);
      const torqueLabel = this.explanationLabel(group, `Torque ${shaft.torque}`, shaft.ink);
      return { ...shaft, speedLabel, torqueLabel, arrow, tip, direction };
    });
    this.explanationLayout = (pixel) => {
      this.camera.updateMatrixWorld();
      const width = Math.max(1, this.container.clientWidth), height = Math.max(1, this.container.clientHeight);
      // Project the flange and shaft silhouette before placing camera-facing labels outside it.
      // This keeps the two readouts clear in both Top and oblique 3D views.
      const projected = cues.map((shaft) => {
        const center = new THREE.Vector3(shaft.x, 0, 23).project(this.camera);
        let low = Infinity, high = -Infinity;
        for (let i = 0; i < 24; i++) for (const z of [-18.5, 18.5]) {
          const angle = i * TAU / 24;
          const point = new THREE.Vector3(shaft.x + Math.cos(angle) * (shaft.radius + 1.5), Math.sin(angle) * (shaft.radius + 1.5), z).project(this.camera);
          const y = (point.y + 1) * height / 2;
          low = Math.min(low, y); high = Math.max(high, y);
        }
        shaft.arrow.position.copy(shaft.tip).addScaledVector(shaft.direction, -9 * pixel);
        return { center, x: (center.x + 1) * width / 2, low, high };
      });
      const placeRow = (property, above) => {
        const labels = cues.map((cue) => cue[property]);
        const halfWidths = labels.map((label) => label.userData.screenHeight * label.userData.labelAspect / 2);
        const positions = projected.map((p, i) => THREE.MathUtils.clamp(p.x, halfWidths[i] + 8, width - halfWidths[i] - 8));
        const order = positions[0] <= positions[1] ? [0, 1] : [1, 0];
        const [left, right] = order;
        const separation = halfWidths[left] + halfWidths[right] + 10;
        if (positions[right] - positions[left] < separation) {
          const middle = (positions[right] + positions[left]) / 2;
          positions[left] = Math.max(halfWidths[left] + 8, middle - separation / 2);
          positions[right] = Math.min(width - halfWidths[right] - 8, positions[left] + separation);
          positions[left] = Math.max(halfWidths[left] + 8, positions[right] - separation);
        }
        const stacked = positions[right] - positions[left] < separation - 1;
        const outer = above ? Math.max(...projected.map((p) => p.high)) : Math.min(...projected.map((p) => p.low));
        labels.forEach((label, i) => {
          const y = outer + (above ? 1 : -1) * (20 + (stacked && i === right ? 29 : 0));
          label.position.set(positions[i] / width * 2 - 1, y / height * 2 - 1, projected[i].center.z).unproject(this.camera);
        });
      };
      placeRow('speedLabel', true);
      placeRow('torqueLabel', false);
    };
  }

  updateExplanationScale(pixel) {
    if (!this.explanationGroup) return;
    this.explanationLayout?.(pixel);
    for (const label of this.explanationLabels) {
      const height = label.userData.screenHeight * pixel;
      label.scale.set(height * label.userData.labelAspect, height, 1);
    }
    this.explanationGroup.traverse((object) => {
      const data = object.userData;
      if (data.teachingStroke) object.scale.x = object.scale.z = data.teachingStroke * pixel;
      if (data.teachingPoint) object.scale.setScalar(data.teachingPoint * pixel / 2);
      if (data.teachingDashed) { object.material.dashSize = 4 * pixel; object.material.gapSize = 3 * pixel; }
      if (data.teachingArc) {
        const { x, radius, start, sweep, segments, widthPx } = data.teachingArc;
        const positions = object.geometry.attributes.position;
        const half = Math.min(radius * 0.15, widthPx * pixel / 2);
        for (let i = 0; i <= segments; i++) {
          const angle = start + sweep * i / segments;
          positions.setXYZ(i * 2, x + Math.cos(angle) * (radius - half), Math.sin(angle) * (radius - half), 23);
          positions.setXYZ(i * 2 + 1, x + Math.cos(angle) * (radius + half), Math.sin(angle) * (radius + half), 23);
        }
        positions.needsUpdate = true;
      }
      if (data.teachingArrow) {
        const length = data.teachingArrow.worldLength ?? data.teachingArrow.pixelLength * pixel;
        const headLength = Math.min(length * 0.35, 8 * pixel);
        const headWidth = Math.min(length * 0.4, 7 * pixel);
        const { shaft, head } = data.teachingArrow;
        shaft.position.y = (length - headLength) / 2;
        shaft.scale.set(2.3 * pixel, length - headLength, 2.3 * pixel);
        head.position.y = length - headLength / 2;
        head.scale.set(headWidth, headLength, headWidth);
      }
    });
  }

  updateCameraRange() {
    if (!this.ready || this.disposed) return;
    const span = Math.max(this.modelWidth || 350, this.modelHeight || 180);
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    if (direction.lengthSq() === 0) direction.set(0, 0, 1);
    this.controls.target.set(this.radii ? (this.radii[1] - this.radii[0]) / 2 : 0, -3, 0);
    // Orthographic scale is independent of distance. Moving back preserves the view while
    // keeping both ends in front of the near plane after a large center-distance change.
    this.camera.position.copy(this.controls.target).addScaledVector(direction, span * 2);
    this.camera.near = 0.1;
    this.camera.far = span * 12 + 1000;
    this.camera.lookAt(this.controls.target);
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.updateLabelScale();
  }

  setView(view) {
    if (view !== 'perspective' && view !== 'top') return;
    this.view = view;
    this.reset();
  }

  reset() {
    if (!this.ready || this.disposed) return;
    const span = Math.max(this.modelWidth || 350, this.modelHeight || 180);
    this.controls.target.set((this.radii ? (this.radii[1] - this.radii[0]) / 2 : 0), -3, 0);
    this.camera.zoom = 1;
    this.camera.up.set(0, 1, 0);
    if (this.view === 'top') this.camera.position.set(this.controls.target.x, -3, span * 2);
    else this.camera.position.copy(this.controls.target).add(new THREE.Vector3(0.25, -0.6, 1.2).normalize().multiplyScalar(span * 2));
    this.updateCameraRange();
  }

  setDimensions(visible) {
    this.dimensionsVisible = Boolean(visible);
    if (this.dimensions) this.dimensions.visible = this.dimensionsVisible && this.explanationMode === 'off';
  }

  setAnimating(animating) { this.animating = Boolean(animating); }

  frame(time) {
    if (this.disposed) return;
    const dt = this.lastTime ? Math.min((time - this.lastTime) / 1000, 0.05) : 0;
    this.lastTime = time;
    if (this.animating && this.driverPulley && !document.hidden) {
      this.phase += dt * 0.7;
      this.driverPulley.rotation.z = -this.phase;
      this.drivenPulley.rotation.z = -this.phase * this.radii[0] / this.radii[1];
      this.placeBeltTeeth();
    }
    this.controls.update();
    if (!this.contextLost) this.renderer.render(this.scene, this.camera);
    this.animationFrame = requestAnimationFrame(this.frame);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (!this.ready) { this.fallback?.remove(); return; }
    cancelAnimationFrame(this.animationFrame);
    this.resizeObserver.disconnect();
    this.controls.removeEventListener('change', this.onControlsChange);
    this.controls.dispose();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);
    releaseTree(this.scene);
    this.keyLight.shadow.map?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
