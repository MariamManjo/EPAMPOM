import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { AssetStatusResponse, GamePhase, PlayerState } from '../shared/gameData';
import {
  ALL_DOORS,
  CELL_SIZE,
  CHECKPOINT_DOORS,
  computeGuidePath,
  ENTRANCE_DOOR,
  EYE_HEIGHT,
  type GuideWaypoint,
  MAZE_DATA,
  PLAYER_RADIUS,
  resolveCircleWallCollisions,
  WALL_HEIGHT,
} from './mazeLayout';

const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _move = new THREE.Vector3();

interface DoorRig {
  id: number;
  pivot: THREE.Group;
  targetAngle: number;
  currentAngle: number;
  statusMat: THREE.MeshStandardMaterial;
}

interface RemoteAvatar {
  group: THREE.Group;
  ring: THREE.Mesh;
  targetX: number;
  targetZ: number;
  targetYaw: number;
  radioActive: boolean;
  name: string;
}

export interface SceneCallbacks {
  onLobbyEntered: () => void;
  onCheckpointApproach: (checkpoint: number) => void;
  onPlayerMove: (x: number, y: number, z: number, yaw: number) => void;
  onGuideStateChange: (active: boolean) => void;
  onLatchTriggered: () => void;
  onContextLost: (lost: boolean) => void;
}

function makePlaqueTexture(
  title: string,
  subtitle?: string,
  bg = '#0f172a',
  accent = '#00b4d8',
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = accent;
  ctx.lineWidth = 6;
  ctx.strokeRect(12, 12, canvas.width - 24, canvas.height - 24);

  ctx.fillStyle = accent;
  ctx.fillRect(28, 28, 12, canvas.height - 56);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 54px "Outfit", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 64, subtitle ? 102 : 128);

  if (subtitle) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 22px "JetBrains Mono", monospace';
    ctx.fillText(subtitle, 64, 166);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeProceduralFloorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#1c2430';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle terrazzo speckle
  for (let i = 0; i < 650; i++) {
    const x = (i * 73) % 512;
    const y = (i * 137) % 512;
    const r = (i % 3) + 1;
    ctx.fillStyle = i % 5 === 0 ? 'rgba(148,163,184,0.16)' : 'rgba(255,255,255,0.06)';
    ctx.fillRect(x, y, r, r);
  }

  // Architectural tile grid lines
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
  ctx.lineWidth = 3;
  for (let p = 0; p <= 512; p += 128) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(512, p);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function makeProceduralWallTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle architectural plaster / panel joints
  for (let i = 0; i < 400; i++) {
    const x = (i * 53) % 256;
    const y = (i * 97) % 256;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(15,23,42,0.03)' : 'rgba(255,255,255,0.22)';
    ctx.fillRect(x, y, 2, 2);
  }

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 212, 256, 44);
  ctx.fillStyle = '#00b4d8';
  ctx.fillRect(0, 208, 256, 4);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function makeNameBadgeSprite(name: string, color: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
  ctx.fillRect(8, 8, 240, 48);
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.strokeRect(8, 8, 240, 48);
  ctx.fillStyle = '#f8fafc';
  ctx.font = '600 24px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name.slice(0, 16), 128, 32);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.25, 0.32, 1);
  return sprite;
}

export class EpamMazeScene {
  private container: HTMLElement;
  private callbacks: SceneCallbacks;
  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private clock = new THREE.Clock();
  private frameId = 0;
  private disposed = false;

  private doors = new Map<number, DoorRig>();
  private remoteAvatars = new Map<string, RemoteAvatar>();
  private victoryParticles: THREE.Points | null = null;
  private disposables: Array<{ dispose: () => void }> = [];

  // Player kinematic state
  public playerX = 0;
  public playerZ = 8.8;
  public playerYaw = 0; // 0 = looking along -Z (toward entrance)
  public playerPitch = 0;
  private unlockedDoors: number[] = [];
  private activeCheckpoint = 1;
  private currentPhase: GamePhase = 'outside';

  // Entry sequence choreography
  private entryElapsed = 0;
  private entryLatchPlayed = false;
  private entryCompleteSent = false;
  private arriveCooldownUntil = 0;

  // Input state
  private keys = new Set<string>();
  private touchMoveX = 0;
  private touchMoveY = 0;
  private draggingLook = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Guide-Me autopilot
  private guideActive = false;
  private guidePath: GuideWaypoint[] = [];
  private lastSyncSentAt = 0;

  constructor(
    container: HTMLElement,
    assets: AssetStatusResponse,
    callbacks: SceneCallbacks,
  ) {
    this.container = container;
    this.callbacks = callbacks;

    this.isSoftwareGl = (() => {
      const probe = document.createElement('canvas').getContext('webgl2');
      if (!probe) return true;
      const ext = probe.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
      const gpu = String(probe.getParameter(param));
      probe.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0f1724);
    this.scene.fog = new THREE.FogExp2(0x0f1724, 0.018);

    const aspect = (container.clientWidth || window.innerWidth) / (container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.1, 140);
    this.camera.rotation.order = 'YXZ';
    this.camera.position.set(this.playerX, EYE_HEIGHT, this.playerZ);

    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = envTex;
    this.disposables.push(envTex);
    pmremGenerator.dispose();

    this.buildLighting();
    this.buildWorld(assets);
    this.bindEvents();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.tick();
  }

  private buildLighting() {
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.72);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff1d6, 1.45);
    sun.position.set(10, 18, 16);
    if (!this.isSoftwareGl) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      sun.shadow.camera.near = 1;
      sun.shadow.camera.far = 50;
      sun.shadow.camera.left = -16;
      sun.shadow.camera.right = 16;
      sun.shadow.camera.top = 16;
      sun.shadow.camera.bottom = -16;
      sun.shadow.bias = -0.0005;
      sun.shadow.normalBias = 0.02;
    }
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight(0x93c5fd, 0.42);
    rim.position.set(-8, 10, -24);
    this.scene.add(rim);

    // Warm interior lobby & corridor pools
    const lobbyLight = new THREE.PointLight(0xfff4e0, 12, 18, 1.5);
    lobbyLight.position.set(0, 3.5, 0);
    this.scene.add(lobbyLight);

    const atriumLight = new THREE.PointLight(0xd8f3dc, 18, 22, 1.4);
    atriumLight.position.set(0, 4.1, -78);
    this.scene.add(atriumLight);
  }

  private buildWorld(assets: AssetStatusResponse) {
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    const floorTex = makeProceduralFloorTexture();
    floorTex.anisotropy = maxAniso;
    floorTex.repeat.set(20, 46);
    this.disposables.push(floorTex);

    const wallTex = makeProceduralWallTexture();
    wallTex.anisotropy = maxAniso;
    wallTex.repeat.set(2, 1);
    this.disposables.push(wallTex);

    // Exterior courtyard stone paving
    const courtMat = new THREE.MeshStandardMaterial({
      color: 0x242d38,
      roughness: 0.88,
      metalness: 0.06,
    });
    const courtGeo = new THREE.PlaneGeometry(40, 22);
    const courtMesh = new THREE.Mesh(courtGeo, courtMat);
    courtMesh.rotation.x = -Math.PI / 2;
    courtMesh.position.set(0, 0, 15);
    courtMesh.receiveShadow = !this.isSoftwareGl;
    this.scene.add(courtMesh);
    this.disposables.push(courtGeo, courtMat);

    // Interior continuous floor (lobby + maze + atrium)
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.36,
      metalness: 0.14,
    });
    const floorGeo = new THREE.PlaneGeometry(36, 92);
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.set(0, 0.005, -42);
    floorMesh.receiveShadow = !this.isSoftwareGl;
    this.scene.add(floorMesh);
    this.disposables.push(floorGeo, floorMat);

    // Architectural ceiling over Lobby + Maze + Atrium
    const ceilingMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.72,
      metalness: 0.2,
    });
    const ceilingGeo = new THREE.PlaneGeometry(36, 92);
    const ceilingMesh = new THREE.Mesh(ceilingGeo, ceilingMat);
    ceilingMesh.rotation.x = Math.PI / 2;
    ceilingMesh.position.set(0, WALL_HEIGHT, -42);
    this.scene.add(ceilingMesh);
    this.disposables.push(ceilingGeo, ceilingMat);

    // Subtle overhead light strips along main maze cells
    const stripGeo = new THREE.BoxGeometry(0.18, 0.04, 2.4);
    const stripMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0xe0f2fe,
      emissiveIntensity: 0.85,
      roughness: 0.2,
    });
    this.disposables.push(stripGeo, stripMat);
    for (let i = 0; i < MAZE_DATA.cells.length; i += 2) {
      const c = MAZE_DATA.cells[i];
      const strip = new THREE.Mesh(stripGeo, stripMat);
      strip.position.set(c.x, WALL_HEIGHT - 0.03, c.z);
      this.scene.add(strip);
    }

    // Build Entrance Stage based on attached assets (GLB -> Photos -> Clearly Labeled Development Scene)
    this.buildEntranceStage(assets, maxAniso);

    // Build Lobby architectural reception & portal
    this.buildLobby(assets, maxAniso);

    // Build Maze & Atrium Walls
    const mazeWallMat = new THREE.MeshStandardMaterial({
      map: wallTex,
      roughness: 0.65,
      metalness: 0.06,
    });
    const exteriorWallMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.55,
      metalness: 0.22,
    });
    const lobbyWallMat = new THREE.MeshStandardMaterial({
      color: 0xdbe4ee,
      roughness: 0.5,
      metalness: 0.08,
    });
    const atriumWallMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.42,
      metalness: 0.1,
    });
    this.disposables.push(mazeWallMat, exteriorWallMat, lobbyWallMat, atriumWallMat);

    for (const w of MAZE_DATA.walls) {
      // If GLB or Photos provide the front facade, skip overlapping placeholder facade boxes
      if (w.kind === 'exterior' && assets.mode !== 'dev' && w.id.startsWith('facade-')) {
        continue;
      }
      const width = w.maxX - w.minX;
      const depth = w.maxZ - w.minZ;
      const geo = new THREE.BoxGeometry(width, w.height, depth);
      const mat =
        w.kind === 'exterior'
          ? exteriorWallMat
          : w.kind === 'lobby'
            ? lobbyWallMat
            : w.kind === 'atrium'
              ? atriumWallMat
              : mazeWallMat;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set((w.minX + w.maxX) / 2, w.height / 2, (w.minZ + w.maxZ) / 2);
      mesh.castShadow = !this.isSoftwareGl;
      mesh.receiveShadow = !this.isSoftwareGl;
      this.scene.add(mesh);
      this.disposables.push(geo);
    }

    // Build 10 Checkpoint Doors
    for (const doorSpec of CHECKPOINT_DOORS) {
      this.buildCheckpointDoor(doorSpec, maxAniso);
    }

    // Build Final EPAM Team Atrium Landmark
    this.buildFinalAtrium(maxAniso);
  }

  private buildEntranceStage(assets: AssetStatusResponse, maxAniso: number) {
    // 1. GLB Mode (epam-entrance.glb)
    if (assets.mode === 'glb' && assets.files.glb) {
      const loader = new GLTFLoader();
      loader.load(
        assets.files.glb,
        (gltf) => {
          const model = gltf.scene;
          model.position.set(0, 0, 4.0);
          this.scene.add(model);

          // Find door mesh/node inside epam-entrance.glb to animate around its hinge
          const doorCandidate =
            model.getObjectByName('Door') ||
            model.getObjectByName('EntranceDoor') ||
            model.getObjectByName('door') ||
            model.getObjectByName('entrance_door');

          if (doorCandidate) {
            const pivot = new THREE.Group();
            pivot.position.copy(doorCandidate.position);
            doorCandidate.parent?.add(pivot);
            doorCandidate.position.set(0, 0, 0);
            pivot.add(doorCandidate);
            const statusMat = new THREE.MeshStandardMaterial({ color: 0x00b4d8 });
            this.doors.set(0, {
              id: 0,
              pivot,
              targetAngle: 0,
              currentAngle: 0,
              statusMat,
            });
          } else {
            this.buildEntranceDoorAssembly(false);
          }
        },
        undefined,
        () => {
          // Fallback to clearly labeled dev entrance if GLB fails to parse
          this.buildDevelopmentFacade(maxAniso);
          this.buildEntranceDoorAssembly(true);
        },
      );
      return;
    }

    // 2. Photo-Based Opening Mode (exterior, open-door, lobby views)
    if (assets.mode === 'photos') {
      const texLoader = new THREE.TextureLoader();

      if (assets.files.exterior) {
        texLoader.load(assets.files.exterior, (tex) => {
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = maxAniso;
          const img = tex.image as HTMLImageElement | undefined;
          const aspect = img && img.height ? img.width / img.height : 16 / 9;
          const height = 5.4;
          const width = height * aspect;
          // Left and right flanking exterior photo panels leaving center doorway open
          const sideW = Math.max(2.0, (width - 2.0) / 2);
          const leftGeo = new THREE.PlaneGeometry(sideW, height);
          const leftMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 });
          const leftMesh = new THREE.Mesh(leftGeo, leftMat);
          leftMesh.position.set(-1.0 - sideW / 2, height / 2, 4.16);
          this.scene.add(leftMesh);

          const rightGeo = new THREE.PlaneGeometry(sideW, height);
          const rightMesh = new THREE.Mesh(rightGeo, leftMat);
          rightMesh.position.set(1.0 + sideW / 2, height / 2, 4.16);
          this.scene.add(rightMesh);

          const lintelGeo = new THREE.PlaneGeometry(2.0, 2.5);
          const lintelMesh = new THREE.Mesh(lintelGeo, leftMat);
          lintelMesh.position.set(0, 4.15, 4.16);
          this.scene.add(lintelMesh);
          this.disposables.push(tex, leftGeo, rightGeo, lintelGeo, leftMat);
        });
      }

      this.buildEntranceDoorAssembly(false, assets.files.openDoor);
      return;
    }

    // 3. Clearly Labeled Development Scene (default when no photos or GLB attached)
    this.buildDevelopmentFacade(maxAniso);
    this.buildEntranceDoorAssembly(true);
  }

  private buildDevelopmentFacade(maxAniso: number) {
    const facadeGroup = new THREE.Group();

    // Architectural cladding fins & canopy
    const darkMetal = new THREE.MeshStandardMaterial({
      color: 0x16202e,
      roughness: 0.35,
      metalness: 0.72,
    });
    const warmStone = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.78,
      metalness: 0.05,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x93c5fd,
      roughness: 0.1,
      metalness: 0.1,
      transparent: true,
      opacity: 0.34,
      clearcoat: 1.0,
    });
    this.disposables.push(darkMetal, warmStone, glassMat);

    // Entrance canopy & threshold step
    const canopyGeo = new THREE.BoxGeometry(5.8, 0.24, 2.2);
    const canopy = new THREE.Mesh(canopyGeo, darkMetal);
    canopy.position.set(0, 3.25, 5.1);
    canopy.castShadow = !this.isSoftwareGl;
    facadeGroup.add(canopy);

    const stepGeo = new THREE.BoxGeometry(3.4, 0.06, 1.4);
    const step = new THREE.Mesh(stepGeo, warmStone);
    step.position.set(0, 0.03, 4.7);
    facadeGroup.add(step);

    // Side architectural window bays
    for (const side of [-1, 1]) {
      const bayFrameGeo = new THREE.BoxGeometry(2.6, 2.8, 0.18);
      const bay = new THREE.Mesh(bayFrameGeo, glassMat);
      bay.position.set(side * 3.4, 1.5, 4.12);
      facadeGroup.add(bay);
      this.disposables.push(bayFrameGeo);

      // Planter box with architectural boxwood
      const planterGeo = new THREE.BoxGeometry(1.4, 0.55, 0.8);
      const planter = new THREE.Mesh(planterGeo, darkMetal);
      planter.position.set(side * 2.5, 0.275, 5.1);
      facadeGroup.add(planter);

      const shrubGeo = new THREE.BoxGeometry(1.2, 0.5, 0.6);
      const shrubMat = new THREE.MeshStandardMaterial({ color: 0x2d5a42, roughness: 0.85 });
      const shrub = new THREE.Mesh(shrubGeo, shrubMat);
      shrub.position.set(side * 2.5, 0.72, 5.1);
      facadeGroup.add(shrub);
      this.disposables.push(planterGeo, shrubGeo, shrubMat);
    }

    // Clearly labeled architectural Development Scene sign over the entrance
    const signTex = makePlaqueTexture(
      'EPAM INSIDE · DEV SCENE',
      'ASSET SLOTS: epam-entrance.glb / exterior.jpg',
      '#0b1220',
      '#00b4d8',
    );
    signTex.anisotropy = maxAniso;
    const signGeo = new THREE.PlaneGeometry(4.8, 1.25);
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      roughness: 0.3,
      metalness: 0.15,
    });
    const sign = new THREE.Mesh(signGeo, signMat);
    sign.position.set(0, 4.35, 4.22);
    facadeGroup.add(sign);

    this.disposables.push(canopyGeo, stepGeo, signTex, signGeo, signMat);
    this.scene.add(facadeGroup);
  }

  private buildEntranceDoorAssembly(isDevScene: boolean, openDoorPhotoUrl?: string | null) {
    const pivot = new THREE.Group();
    pivot.position.set(ENTRANCE_DOOR.hingeX, 0, ENTRANCE_DOOR.hingeZ);

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.3,
      metalness: 0.75,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xbae6fd,
      roughness: 0.08,
      metalness: 0.08,
      transparent: true,
      opacity: 0.48,
      clearcoat: 1.0,
    });
    const handleMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.18,
      metalness: 0.92,
    });

    // Door leaf extends from x=0 to x=2.0 relative to left hinge
    const topRailGeo = new THREE.BoxGeometry(2.0, 0.18, 0.1);
    const topRail = new THREE.Mesh(topRailGeo, frameMat);
    topRail.position.set(1.0, 2.71, 0);
    pivot.add(topRail);

    const botRailGeo = new THREE.BoxGeometry(2.0, 0.24, 0.1);
    const botRail = new THREE.Mesh(botRailGeo, frameMat);
    botRail.position.set(1.0, 0.12, 0);
    pivot.add(botRail);

    const stileGeo = new THREE.BoxGeometry(0.14, 2.8, 0.1);
    const leftStile = new THREE.Mesh(stileGeo, frameMat);
    leftStile.position.set(0.07, 1.4, 0);
    const rightStile = new THREE.Mesh(stileGeo, frameMat);
    rightStile.position.set(1.93, 1.4, 0);
    pivot.add(leftStile, rightStile);

    const glassGeo = new THREE.BoxGeometry(1.72, 2.38, 0.04);
    const glass = new THREE.Mesh(glassGeo, glassMat);
    glass.position.set(1.0, 1.43, 0);
    pivot.add(glass);

    if (openDoorPhotoUrl) {
      const tex = new THREE.TextureLoader().load(openDoorPhotoUrl);
      tex.colorSpace = THREE.SRGBColorSpace;
      const pMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45 });
      const pGeo = new THREE.PlaneGeometry(1.72, 2.38);
      const pMesh = new THREE.Mesh(pGeo, pMat);
      pMesh.position.set(1.0, 1.43, 0.03);
      pivot.add(pMesh);
      this.disposables.push(tex, pMat, pGeo);
    }

    const pushBarGeo = new THREE.CylinderGeometry(0.025, 0.025, 1.1, 12);
    pushBarGeo.rotateZ(Math.PI / 2);
    const pushBar = new THREE.Mesh(pushBarGeo, handleMat);
    pushBar.position.set(1.1, 1.05, 0.09);
    pivot.add(pushBar);

    // Door plaque
    const badgeTex = makePlaqueTexture(
      isDevScene ? 'ENTRANCE · DEV' : 'EPAM TBILISI',
      isDevScene ? 'SLOT: open-door.jpg' : 'WELCOME',
      '#0f172a',
      '#00b4d8',
    );
    const badgeGeo = new THREE.PlaneGeometry(1.1, 0.44);
    const badgeMat = new THREE.MeshStandardMaterial({ map: badgeTex, roughness: 0.25 });
    const badge = new THREE.Mesh(badgeGeo, badgeMat);
    badge.position.set(1.0, 1.72, 0.04);
    pivot.add(badge);

    // Outer frame header lintel above entrance door
    const headerGeo = new THREE.BoxGeometry(2.16, 1.2, 0.28);
    const header = new THREE.Mesh(headerGeo, frameMat);
    header.position.set(0, 3.4, 4.0);
    this.scene.add(header);

    this.scene.add(pivot);
    this.disposables.push(
      frameMat,
      glassMat,
      handleMat,
      topRailGeo,
      botRailGeo,
      stileGeo,
      glassGeo,
      pushBarGeo,
      badgeTex,
      badgeGeo,
      badgeMat,
      headerGeo,
    );

    this.doors.set(0, {
      id: 0,
      pivot,
      targetAngle: 0,
      currentAngle: 0,
      statusMat: frameMat,
    });
  }

  private buildLobby(assets: AssetStatusResponse, maxAniso: number) {
    // Reception desk on left side of lobby (x = -3.8, z = -0.6)
    const deskGroup = new THREE.Group();
    const deskBaseMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.45,
      metalness: 0.25,
    });
    const deskTopMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.28,
      metalness: 0.08,
    });
    const deskBaseGeo = new THREE.BoxGeometry(1.2, 1.05, 3.2);
    const deskBase = new THREE.Mesh(deskBaseGeo, deskBaseMat);
    deskBase.position.set(-4.1, 0.525, -0.5);
    const deskTopGeo = new THREE.BoxGeometry(1.36, 0.08, 3.36);
    const deskTop = new THREE.Mesh(deskTopGeo, deskTopMat);
    deskTop.position.set(-4.1, 1.09, -0.5);
    deskGroup.add(deskBase, deskTop);
    this.scene.add(deskGroup);
    this.disposables.push(deskBaseMat, deskTopMat, deskBaseGeo, deskTopGeo);

    // Lobby wall display: real lobby.jpg if provided, otherwise clearly labeled Dev Lobby plaque
    if (assets.files.lobby) {
      const tex = new THREE.TextureLoader().load(assets.files.lobby);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = maxAniso;
      const pGeo = new THREE.PlaneGeometry(5.4, 2.8);
      const pMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.4 });
      const pMesh = new THREE.Mesh(pGeo, pMat);
      pMesh.position.set(5.82, 1.95, 0);
      pMesh.rotation.y = -Math.PI / 2;
      this.scene.add(pMesh);
      this.disposables.push(tex, pGeo, pMat);
    } else {
      const lobbyTex = makePlaqueTexture(
        'LOBBY · DEV VIEW',
        'ASSET SLOT: lobby.jpg · 10 DOORS AHEAD',
        '#0f172a',
        '#00b4d8',
      );
      lobbyTex.anisotropy = maxAniso;
      const pGeo = new THREE.PlaneGeometry(4.4, 1.9);
      const pMat = new THREE.MeshStandardMaterial({ map: lobbyTex, roughness: 0.35 });
      const pMesh = new THREE.Mesh(pGeo, pMat);
      pMesh.position.set(5.82, 2.0, 0);
      pMesh.rotation.y = -Math.PI / 2;
      this.scene.add(pMesh);
      this.disposables.push(lobbyTex, pGeo, pMat);
    }

    // Optional signage texture on north lobby header above maze entrance
    const portalHeaderTex = assets.files.signage
      ? new THREE.TextureLoader().load(assets.files.signage)
      : makePlaqueTexture('TEN DOORS MAZE', 'SPEAK OR TAP · TEAM OF THREE', '#0f172a', '#10b981');
    portalHeaderTex.colorSpace = THREE.SRGBColorSpace;
    const hGeo = new THREE.PlaneGeometry(3.4, 0.95);
    const hMat = new THREE.MeshStandardMaterial({ map: portalHeaderTex, roughness: 0.3 });
    const hMesh = new THREE.Mesh(hGeo, hMat);
    hMesh.position.set(0, 3.25, -3.82);
    this.scene.add(hMesh);
    this.disposables.push(portalHeaderTex, hGeo, hMat);
  }

  private buildCheckpointDoor(spec: (typeof CHECKPOINT_DOORS)[number], maxAniso: number) {
    const doorRoot = new THREE.Group();
    doorRoot.position.set(spec.x, 0, spec.z);
    if (spec.orientation === 'ew') {
      doorRoot.rotation.y = Math.PI / 2;
    }

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.38,
      metalness: 0.65,
    });
    const statusMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      emissive: 0x00b4d8,
      emissiveIntensity: spec.id === 1 ? 0.9 : 0.15,
      roughness: 0.25,
    });

    // Header lintel & status light bar
    const lintelGeo = new THREE.BoxGeometry(2.0, 1.0, 0.26);
    const lintel = new THREE.Mesh(lintelGeo, frameMat);
    lintel.position.set(0, 3.3, 0);
    doorRoot.add(lintel);

    const statusBarGeo = new THREE.BoxGeometry(1.6, 0.1, 0.3);
    const statusBar = new THREE.Mesh(statusBarGeo, statusMat);
    statusBar.position.set(0, 2.86, 0);
    doorRoot.add(statusBar);

    this.scene.add(doorRoot);

    // Hinged door leaf pivot in world space
    const pivot = new THREE.Group();
    pivot.position.set(spec.hingeX, 0, spec.hingeZ);
    if (spec.orientation === 'ew') {
      pivot.rotation.y = -Math.PI / 2;
    }

    const leafMat = new THREE.MeshStandardMaterial({
      color: 0x283548,
      roughness: 0.42,
      metalness: 0.38,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x7dd3fc,
      roughness: 0.1,
      metalness: 0.1,
      transparent: true,
      opacity: 0.42,
      clearcoat: 0.9,
    });
    const handleMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.2,
      metalness: 0.9,
    });

    const leafGeo = new THREE.BoxGeometry(1.76, 2.76, 0.1);
    const leaf = new THREE.Mesh(leafGeo, leafMat);
    leaf.position.set(0.9, 1.38, 0);
    leaf.castShadow = !this.isSoftwareGl;
    pivot.add(leaf);

    // Vision slit glass
    const slitGeo = new THREE.BoxGeometry(0.24, 1.85, 0.12);
    const slit = new THREE.Mesh(slitGeo, glassMat);
    slit.position.set(1.42, 1.5, 0);
    pivot.add(slit);

    // Lever handles both sides
    const handleGeo = new THREE.BoxGeometry(0.18, 0.04, 0.18);
    const handle = new THREE.Mesh(handleGeo, handleMat);
    handle.position.set(1.6, 1.05, 0);
    pivot.add(handle);

    // Door Number Plaque (visible on both sides)
    const plaqueTex = makePlaqueTexture(
      `DOOR ${spec.label}`,
      spec.id === 10 ? 'FINAL CHECKPOINT' : `CHECKPOINT ${spec.id} OF 10`,
      '#0b1220',
      spec.id === 10 ? '#f59e0b' : '#00b4d8',
    );
    plaqueTex.anisotropy = maxAniso;
    const plaqueGeo = new THREE.PlaneGeometry(1.05, 0.52);
    const plaqueMat = new THREE.MeshStandardMaterial({ map: plaqueTex, roughness: 0.25 });
    const plaqueFront = new THREE.Mesh(plaqueGeo, plaqueMat);
    plaqueFront.position.set(0.85, 1.85, 0.056);
    const plaqueBack = new THREE.Mesh(plaqueGeo, plaqueMat);
    plaqueBack.position.set(0.85, 1.85, -0.056);
    plaqueBack.rotation.y = Math.PI;
    pivot.add(plaqueFront, plaqueBack);

    this.scene.add(pivot);
    this.disposables.push(
      frameMat,
      lintelGeo,
      statusBarGeo,
      leafMat,
      glassMat,
      handleMat,
      leafGeo,
      slitGeo,
      handleGeo,
      plaqueTex,
      plaqueGeo,
      plaqueMat,
    );

    this.doors.set(spec.id, {
      id: spec.id,
      pivot,
      targetAngle: 0,
      currentAngle: 0,
      statusMat,
    });
  }

  private buildFinalAtrium(maxAniso: number) {
    const podiumGroup = new THREE.Group();
    podiumGroup.position.set(0, 0, -78);

    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.35,
      metalness: 0.5,
    });
    const baseGeo = new THREE.CylinderGeometry(1.4, 1.6, 0.32, 24);
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.y = 0.16;
    podiumGroup.add(base);

    const bannerTex = makePlaqueTexture(
      'WELCOME TO THE EPAM TEAM',
      'TBILISI · TEN DOORS COMPLETE',
      '#064e3b',
      '#34d399',
    );
    bannerTex.anisotropy = maxAniso;
    const bannerGeo = new THREE.PlaneGeometry(5.2, 2.1);
    const bannerMat = new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.25 });
    const banner = new THREE.Mesh(bannerGeo, bannerMat);
    banner.position.set(0, 2.35, -3.5);
    podiumGroup.add(banner);

    // Subtle celebration particles (hidden until victory)
    const count = 90;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 9;
      positions[i * 3 + 1] = 0.4 + Math.random() * 3.4;
      positions[i * 3 + 2] = -78 + (Math.random() - 0.5) * 9;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const pMat = new THREE.PointsMaterial({
      color: 0x34d399,
      size: 0.12,
      transparent: true,
      opacity: 0.85,
    });
    this.victoryParticles = new THREE.Points(pGeo, pMat);
    this.victoryParticles.visible = false;
    this.scene.add(this.victoryParticles);

    this.scene.add(podiumGroup);
    this.disposables.push(baseMat, baseGeo, bannerTex, bannerGeo, bannerMat, pGeo, pMat);
  }

  private bindEvents() {
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);

    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('webglcontextlost', this.onContextLost);
    dom.addEventListener('webglcontextrestored', this.onContextRestored);
  }

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.callbacks.onContextLost(true);
  };

  private onContextRestored = () => {
    this.callbacks.onContextLost(false);
  };

  private onResize = () => {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;
    const code = e.code;
    this.keys.add(code);
    if (
      ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(
        code,
      )
    ) {
      if (this.guideActive) {
        this.stopGuide();
      }
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private onPointerDown = (e: PointerEvent) => {
    this.draggingLook = true;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
  };

  private onPointerMove = (e: PointerEvent) => {
    if (!this.draggingLook) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.addLookDelta(dx, dy);
  };

  private onPointerUp = () => {
    this.draggingLook = false;
  };

  public addLookDelta(dx: number, dy: number) {
    if (this.currentPhase === 'outside' || this.currentPhase === 'entering') return;
    this.playerYaw -= dx * 0.0042;
    this.playerPitch = THREE.MathUtils.clamp(this.playerPitch - dy * 0.0032, -0.55, 0.55);
  }

  public setTouchMove(x: number, y: number) {
    this.touchMoveX = x;
    this.touchMoveY = y;
    if (Math.hypot(x, y) > 0.15 && this.guideActive) {
      this.stopGuide();
    }
  }

  public syncRoomState(
    phase: GamePhase,
    checkpoint: number,
    unlockedDoors: number[],
    players: PlayerState[],
    localPlayerId: string,
  ) {
    const prevPhase = this.currentPhase;
    this.currentPhase = phase;
    this.activeCheckpoint = checkpoint;
    this.unlockedDoors = unlockedDoors;

    if (phase === 'entering' && prevPhase !== 'entering') {
      this.entryElapsed = 0;
      this.entryLatchPlayed = false;
      this.entryCompleteSent = false;
      this.playerX = 0;
      this.playerZ = 8.8;
      this.playerYaw = 0;
      this.playerPitch = 0;
      this.stopGuide();
    }

    if (phase === 'outside' && prevPhase !== 'outside') {
      this.playerX = 0;
      this.playerZ = 8.8;
      this.playerYaw = 0;
      this.playerPitch = 0;
      this.stopGuide();
    }

    if (phase === 'failed' && prevPhase !== 'failed') {
      // Return the team outside smoothly
      this.playerX = 0;
      this.playerZ = 8.8;
      this.playerYaw = 0;
      this.playerPitch = 0;
      this.stopGuide();
    }

    if (phase === 'exploring' && prevPhase !== 'exploring') {
      this.arriveCooldownUntil = performance.now() + 1000;
    }

    // Update door hinge targets & indicator colors
    for (const [id, rig] of this.doors.entries()) {
      const isEntrance = id === 0;
      const openEntrance = isEntrance && (phase !== 'outside' && phase !== 'failed');
      const isUnlocked = openEntrance || unlockedDoors.includes(id);

      if (isEntrance) {
        rig.targetAngle =
          phase === 'entering' && this.entryElapsed < 0.7
            ? 0
            : openEntrance
              ? 1.52
              : 0;
      } else {
        rig.targetAngle = isUnlocked ? 1.52 : 0;
      }

      if (!isEntrance) {
        if (isUnlocked) {
          rig.statusMat.emissive.setHex(0x10b981);
          rig.statusMat.emissiveIntensity = 1.0;
        } else if (id === checkpoint) {
          rig.statusMat.emissive.setHex(0xf59e0b);
          rig.statusMat.emissiveIntensity = 1.1;
        } else {
          rig.statusMat.emissive.setHex(0x00b4d8);
          rig.statusMat.emissiveIntensity = 0.15;
        }
      }
    }

    if (this.victoryParticles) {
      this.victoryParticles.visible = phase === 'victory';
    }

    // Sync teammate avatars
    const seenIds = new Set<string>();
    for (const p of players) {
      if (p.id === localPlayerId) continue;
      seenIds.add(p.id);
      let avatar = this.remoteAvatars.get(p.id);
      if (!avatar) {
        avatar = this.createRemoteAvatar(p);
        this.remoteAvatars.set(p.id, avatar);
        this.scene.add(avatar.group);
      }
      avatar.targetX = p.x;
      avatar.targetZ = p.z;
      avatar.targetYaw = p.yaw;
      avatar.radioActive = p.radioActive;
      avatar.ring.visible = p.radioActive;
    }
    for (const [id, avatar] of this.remoteAvatars.entries()) {
      if (!seenIds.has(id)) {
        this.scene.remove(avatar.group);
        this.remoteAvatars.delete(id);
      }
    }
  }

  public updateRemotePlayer(p: PlayerState) {
    const avatar = this.remoteAvatars.get(p.id);
    if (!avatar) return;
    avatar.targetX = p.x;
    avatar.targetZ = p.z;
    avatar.targetYaw = p.yaw;
    avatar.radioActive = p.radioActive;
    avatar.ring.visible = p.radioActive;
  }

  private createRemoteAvatar(p: PlayerState): RemoteAvatar {
    const group = new THREE.Group();
    group.position.set(p.x, 0, p.z);

    const color = new THREE.Color(p.color || '#00b4d8');
    const bodyMat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.32,
      metalness: 0.45,
    });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.25,
      metalness: 0.2,
    });

    const baseGeo = new THREE.CylinderGeometry(0.28, 0.34, 1.15, 16);
    const base = new THREE.Mesh(baseGeo, bodyMat);
    base.position.y = 0.65;
    group.add(base);

    const headGeo = new THREE.SphereGeometry(0.2, 16, 16);
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.y = 1.48;
    group.add(head);

    const visorGeo = new THREE.BoxGeometry(0.24, 0.08, 0.12);
    const visorMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      emissive: color,
      emissiveIntensity: 0.7,
    });
    const visor = new THREE.Mesh(visorGeo, visorMat);
    visor.position.set(0, 1.5, -0.15);
    group.add(visor);

    const ringGeo = new THREE.RingGeometry(0.38, 0.46, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.04;
    ring.visible = p.radioActive;
    group.add(ring);

    const badge = makeNameBadgeSprite(p.name, p.color || '#00b4d8');
    badge.position.set(0, 1.98, 0);
    group.add(badge);

    this.disposables.push(bodyMat, headMat, baseGeo, headGeo, visorGeo, visorMat, ringGeo, ringMat);

    return {
      group,
      ring,
      targetX: p.x,
      targetZ: p.z,
      targetYaw: p.yaw,
      radioActive: p.radioActive,
      name: p.name,
    };
  }

  public startGuide() {
    if (this.currentPhase !== 'exploring') return;
    const path = computeGuidePath(this.playerX, this.playerZ, this.activeCheckpoint);
    if (path.length === 0) return;
    this.guidePath = path;
    this.guideActive = true;
    this.callbacks.onGuideStateChange(true);
  }

  public stopGuide() {
    if (!this.guideActive) return;
    this.guideActive = false;
    this.guidePath = [];
    this.callbacks.onGuideStateChange(false);
  }

  private updateEntryChoreography(dt: number) {
    this.entryElapsed += dt;
    const entranceRig = this.doors.get(0);

    // 0.0s -> 1.1s: Standing outside while host begins greeting
    // 1.1s: Latch clicks, door swings open around hinge
    if (this.entryElapsed >= 1.1 && !this.entryLatchPlayed) {
      this.entryLatchPlayed = true;
      this.callbacks.onLatchTriggered();
      if (entranceRig) {
        entranceRig.targetAngle = 1.52;
      }
    }

    // 1.8s -> 5.4s: Walk smoothly through threshold into the lobby
    if (this.entryElapsed >= 1.8 && this.entryElapsed < 5.6) {
      const t = Math.min(1, (this.entryElapsed - 1.8) / 3.6);
      const smooth = t * t * (3 - 2 * t);
      this.playerZ = THREE.MathUtils.lerp(8.8, 0.2, smooth);
      this.playerX = THREE.MathUtils.lerp(0, 0, smooth);
      this.playerYaw = 0;
      this.playerPitch = Math.sin(smooth * Math.PI) * 0.03;
    }

    // 5.6s -> 8.0s: Pause in lobby so visitor takes in the space, then introduce maze
    if (this.entryElapsed >= 5.6 && this.entryElapsed < 8.0) {
      const lookT = (this.entryElapsed - 5.6) / 2.4;
      this.playerYaw = Math.sin(lookT * Math.PI * 2) * 0.22;
    }

    if (this.entryElapsed >= 8.0 && !this.entryCompleteSent) {
      this.entryCompleteSent = true;
      this.playerYaw = 0;
      this.playerPitch = 0;
      this.callbacks.onLobbyEntered();
    }
  }

  private updateMovement(dt: number) {
    const canMove =
      this.currentPhase === 'exploring' || this.currentPhase === 'victory';
    if (!canMove) return;

    if (this.guideActive && this.guidePath.length > 0 && this.currentPhase === 'exploring') {
      const wp = this.guidePath[0];
      const dx = wp.x - this.playerX;
      const dz = wp.z - this.playerZ;
      const dist = Math.hypot(dx, dz);

      if (dist < 0.22) {
        if (wp.yaw !== undefined) {
          this.playerYaw = wp.yaw;
        }
        this.guidePath.shift();
        if (this.guidePath.length === 0) {
          this.stopGuide();
        }
      } else {
        // Desired yaw faces along (dx, dz) where camera looks along (-sin(yaw), -cos(yaw))
        const targetYaw = Math.atan2(-dx, -dz);
        let diff = targetYaw - this.playerYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.playerYaw += diff * Math.min(1, dt * 6.5);
        this.playerPitch = THREE.MathUtils.damp(this.playerPitch, 0, 6, dt);

        const speed = 4.4;
        const step = Math.min(dist, speed * dt);
        this.playerX += (dx / dist) * step;
        this.playerZ += (dz / dist) * step;
      }
    } else {
      // Manual keyboard + mobile thumbstick movement
      let turnInput = 0;
      if (this.keys.has('ArrowLeft') || this.keys.has('KeyQ')) turnInput += 1;
      if (this.keys.has('ArrowRight') || this.keys.has('KeyE')) turnInput -= 1;
      this.playerYaw += turnInput * 2.1 * dt;

      let forwardInput = this.touchMoveY;
      let strafeInput = this.touchMoveX;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) forwardInput += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) forwardInput -= 1;
      if (this.keys.has('KeyD')) strafeInput += 1;
      if (this.keys.has('KeyA')) strafeInput -= 1;

      if (Math.abs(forwardInput) > 0.01 || Math.abs(strafeInput) > 0.01) {
        _forward.set(-Math.sin(this.playerYaw), 0, -Math.cos(this.playerYaw));
        _right.set(Math.cos(this.playerYaw), 0, -Math.sin(this.playerYaw));
        _move
          .set(0, 0, 0)
          .addScaledVector(_forward, forwardInput)
          .addScaledVector(_right, strafeInput);
        if (_move.lengthSq() > 1) _move.normalize();

        const moveSpeed = 4.1;
        const nextX = this.playerX + _move.x * moveSpeed * dt;
        const nextZ = this.playerZ + _move.z * moveSpeed * dt;

        const openIds = [0, ...this.unlockedDoors];
        const resolved = resolveCircleWallCollisions(nextX, nextZ, PLAYER_RADIUS, openIds);
        this.playerX = resolved.x;
        this.playerZ = resolved.z;
      }
    }

    // Check active checkpoint proximity trigger
    if (
      this.currentPhase === 'exploring' &&
      performance.now() > this.arriveCooldownUntil
    ) {
      const targetDoor = CHECKPOINT_DOORS.find((d) => d.id === this.activeCheckpoint);
      if (targetDoor) {
        const distToDoor = Math.hypot(
          this.playerX - targetDoor.approachX,
          this.playerZ - targetDoor.approachZ,
        );
        if (distToDoor < 1.35) {
          this.stopGuide();
          this.callbacks.onCheckpointApproach(this.activeCheckpoint);
        }
      }
    }

    // Periodically sync player position to teammates
    const now = performance.now();
    if (now - this.lastSyncSentAt > 95) {
      this.lastSyncSentAt = now;
      this.callbacks.onPlayerMove(this.playerX, EYE_HEIGHT, this.playerZ, this.playerYaw);
    }
  }

  private tick = () => {
    if (this.disposed) return;
    const dt = Math.min(this.clock.getDelta(), 0.08);

    if (this.currentPhase === 'entering') {
      this.updateEntryChoreography(dt);
    } else {
      this.updateMovement(dt);
    }

    // Smooth door hinge swings
    for (const rig of this.doors.values()) {
      rig.currentAngle = THREE.MathUtils.damp(rig.currentAngle, rig.targetAngle, 5.5, dt);
      const spec = ALL_DOORS.find((d) => d.id === rig.id);
      const baseRot = spec?.orientation === 'ew' ? -Math.PI / 2 : 0;
      const swing = (spec?.swingDir ?? 1) * rig.currentAngle;
      rig.pivot.rotation.y = baseRot + swing;
    }

    // Smooth remote teammate interpolation
    for (const avatar of this.remoteAvatars.values()) {
      avatar.group.position.x = THREE.MathUtils.damp(avatar.group.position.x, avatar.targetX, 8, dt);
      avatar.group.position.z = THREE.MathUtils.damp(avatar.group.position.z, avatar.targetZ, 8, dt);
      avatar.group.rotation.y = THREE.MathUtils.damp(avatar.group.rotation.y, avatar.targetYaw, 8, dt);
    }

    // Gentle celebration drift in victory atrium
    if (this.victoryParticles && this.victoryParticles.visible) {
      this.victoryParticles.rotation.y += dt * 0.15;
    }

    this.camera.position.set(this.playerX, EYE_HEIGHT, this.playerZ);
    this.camera.rotation.y = this.playerYaw;
    this.camera.rotation.x = this.playerPitch;

    this.renderer.render(this.scene, this.camera);

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);

    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.onPointerDown);
    dom.removeEventListener('webglcontextlost', this.onContextLost);
    dom.removeEventListener('webglcontextrestored', this.onContextRestored);

    for (const d of this.disposables) {
      d.dispose();
    }
    this.renderer.dispose();
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}
