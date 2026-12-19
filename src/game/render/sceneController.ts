import * as THREE from 'three';
import { FELT_THEMES } from '../config';
import type {
  AimPreview,
  BallState,
  CameraMode,
  FeltThemeId,
  TableGeometry,
  Vec2,
} from '../types';
import { buildCueStick, buildPoolTable, type TableBuildResult } from './tableBuilder';
import { createBallTexture, createContactShadowTexture } from './textures';

export interface SceneRenderState {
  balls: BallState[];
  aimPreview: AimPreview | null;
  aimDirection: Vec2;
  power: number;
  isCharging: boolean;
  showCue: boolean;
  placingCue: boolean;
  kitchenOnly: boolean;
  cuePlacementPos: Vec2;
  isCuePlacementValid: boolean;
  cameraMode: CameraMode;
}

/**
 * Manages the Three.js WebGL renderer, fixed elevated 2.5D camera, studio lighting,
 * billiard table, 16 phenolic-gloss balls with quaternion rolling rotation, cue stick,
 * and ghost-ball aiming guide.
 */
export class BilliardsSceneController {
  private container: HTMLElement;
  private table: TableGeometry;
  private ballRadius: number;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private isSoftwareGl: boolean;
  private maxAnisotropy: number;

  private tableBuilt: TableBuildResult;
  private cueStick: { group: THREE.Group; dispose: () => void };
  private cuePivot: THREE.Group;

  private ballMeshes = new Map<number, THREE.Mesh>();
  private ballShadows = new Map<number, THREE.Mesh>();
  private ballTextures: THREE.CanvasTexture[] = [];
  private sharedBallGeo: THREE.SphereGeometry;
  private sharedShadowGeo: THREE.PlaneGeometry;
  private shadowTex: THREE.CanvasTexture;

  // Aiming guide objects
  private aimGroup = new THREE.Group();
  private aimLine: THREE.Line;
  private ghostBallMesh: THREE.Mesh;
  private objectLine: THREE.Line;
  private deflectLine: THREE.Line;
  private aimLinePositions = new Float32Array(6);
  private objectLinePositions = new Float32Array(6);
  private deflectLinePositions = new Float32Array(6);

  // Ball-in-hand placement visuals
  private placementRing: THREE.Mesh;
  private kitchenOverlay: THREE.Mesh;

  // Reusable math objects (zero GC in render loop)
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private feltPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.031);
  private intersectOut = new THREE.Vector3();
  private targetCamPos = new THREE.Vector3();
  private camLookTarget = new THREE.Vector3(0, 0.01, 0.02);

  // Pacing / animation state
  private frameId = 0;
  private disposed = false;
  private resizeObserver: ResizeObserver;
  private currentCamMode: CameraMode = 'perspective';
  private lastTickTime = 0;
  private onFrameTick: (dt: number) => SceneRenderState;
  private onContextLost?: () => void;
  private onContextRestored?: () => void;

  // Reusable cue pullback smoothing
  private displayedPullback = 0;

  constructor(options: {
    container: HTMLElement;
    table: TableGeometry;
    ballRadius: number;
    feltTheme: FeltThemeId;
    onFrameTick: (dt: number) => SceneRenderState;
    onContextLost?: () => void;
    onContextRestored?: () => void;
  }) {
    this.container = options.container;
    this.table = options.table;
    this.ballRadius = options.ballRadius;
    this.onFrameTick = options.onFrameTick;
    this.onContextLost = options.onContextLost;
    this.onContextRestored = options.onContextRestored;
    this.feltPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.ballRadius);

    // Detect software WebGL (SwiftShader / llvmpipe / WARP) from renderer string only
    this.isSoftwareGl = (() => {
      const probe = document.createElement('canvas');
      const gl = probe.getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    this.container.appendChild(this.renderer.domElement);

    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);

    this.maxAnisotropy = this.renderer.capabilities.getMaxAnisotropy();

    // Scene & moody upscale billiard room backdrop
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#101518');
    this.scene.fog = new THREE.Fog('#101518', 7.5, 16);

    // Procedural studio environment map for crisp ball lacquer & brass reflections
    this.setupEnvironment();

    // 2.5D elevated perspective camera
    this.camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 30);
    this.updateCameraTarget('perspective', width, height);
    this.camera.position.copy(this.targetCamPos);
    this.camera.lookAt(this.camLookTarget);

    // Warm/cool 3-point lighting rig (overhead warm pool lamp + cool ambient fill + rim)
    this.setupLighting();

    // Build pool table
    this.tableBuilt = buildPoolTable(this.table, FELT_THEMES[options.feltTheme], this.maxAnisotropy);
    this.scene.add(this.tableBuilt.group);

    // Build 16 phenolic balls + grounded contact shadows
    this.sharedBallGeo = new THREE.SphereGeometry(this.ballRadius, 36, 28);
    this.sharedShadowGeo = new THREE.PlaneGeometry(this.ballRadius * 2.75, this.ballRadius * 2.75);
    this.shadowTex = createContactShadowTexture();

    for (let id = 0; id <= 15; id++) {
      const tex = createBallTexture(id, this.maxAnisotropy);
      this.ballTextures.push(tex);
      const mat = new THREE.MeshPhysicalMaterial({
        map: tex,
        roughness: id === 0 ? 0.11 : 0.14,
        metalness: 0.02,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        envMapIntensity: 0.85,
      });
      const mesh = new THREE.Mesh(this.sharedBallGeo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      this.ballMeshes.set(id, mesh);
      this.scene.add(mesh);

      const shadowMat = new THREE.MeshBasicMaterial({
        map: this.shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.65,
      });
      const shadowMesh = new THREE.Mesh(this.sharedShadowGeo, shadowMat);
      shadowMesh.rotation.x = -Math.PI / 2;
      shadowMesh.position.y = 0.0016;
      this.ballShadows.set(id, shadowMesh);
      this.scene.add(shadowMesh);
    }

    // Build composite 3D cue stick inside a pivot group
    this.cuePivot = new THREE.Group();
    this.cueStick = buildCueStick();
    // Slight realistic 6-degree downward elevation toward the cue ball
    this.cueStick.group.rotation.z = -0.105;
    this.cuePivot.add(this.cueStick.group);
    this.scene.add(this.cuePivot);

    // Build aiming guides
    const aimLineGeo = new THREE.BufferGeometry();
    aimLineGeo.setAttribute('position', new THREE.BufferAttribute(this.aimLinePositions, 3));
    const aimLineMat = new THREE.LineDashedMaterial({
      color: '#f8fafc',
      transparent: true,
      opacity: 0.86,
      dashSize: 0.032,
      gapSize: 0.02,
      depthTest: false,
    });
    this.aimLine = new THREE.Line(aimLineGeo, aimLineMat);
    this.aimLine.renderOrder = 20;
    this.aimGroup.add(this.aimLine);

    const ghostGeo = new THREE.RingGeometry(this.ballRadius * 0.82, this.ballRadius * 1.0, 32);
    ghostGeo.rotateX(-Math.PI / 2);
    const ghostMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.78,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this.ghostBallMesh = new THREE.Mesh(ghostGeo, ghostMat);
    this.ghostBallMesh.position.y = 0.004;
    this.ghostBallMesh.renderOrder = 21;
    this.aimGroup.add(this.ghostBallMesh);

    const objLineGeo = new THREE.BufferGeometry();
    objLineGeo.setAttribute('position', new THREE.BufferAttribute(this.objectLinePositions, 3));
    const objLineMat = new THREE.LineBasicMaterial({
      color: '#f2c14e',
      transparent: true,
      opacity: 0.92,
      depthTest: false,
    });
    this.objectLine = new THREE.Line(objLineGeo, objLineMat);
    this.objectLine.renderOrder = 20;
    this.aimGroup.add(this.objectLine);

    const defLineGeo = new THREE.BufferGeometry();
    defLineGeo.setAttribute('position', new THREE.BufferAttribute(this.deflectLinePositions, 3));
    const defLineMat = new THREE.LineDashedMaterial({
      color: '#cbd5e1',
      transparent: true,
      opacity: 0.58,
      dashSize: 0.024,
      gapSize: 0.018,
      depthTest: false,
    });
    this.deflectLine = new THREE.Line(defLineGeo, defLineMat);
    this.deflectLine.renderOrder = 19;
    this.aimGroup.add(this.deflectLine);

    this.scene.add(this.aimGroup);

    // Ball-in-hand placement ring & kitchen highlight
    const pRingGeo = new THREE.RingGeometry(this.ballRadius * 1.18, this.ballRadius * 1.48, 36);
    pRingGeo.rotateX(-Math.PI / 2);
    const pRingMat = new THREE.MeshBasicMaterial({
      color: '#f2c14e',
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.placementRing = new THREE.Mesh(pRingGeo, pRingMat);
    this.placementRing.position.y = 0.005;
    this.placementRing.visible = false;
    this.scene.add(this.placementRing);

    const kitchenWidth = this.table.headStringX - -this.table.halfLength;
    const kitchenGeo = new THREE.PlaneGeometry(kitchenWidth, this.table.halfWidth * 2);
    kitchenGeo.rotateX(-Math.PI / 2);
    const kitchenMat = new THREE.MeshBasicMaterial({
      color: '#f2c14e',
      transparent: true,
      opacity: 0.1,
      depthWrite: false,
    });
    this.kitchenOverlay = new THREE.Mesh(kitchenGeo, kitchenMat);
    this.kitchenOverlay.position.set(-this.table.halfLength + kitchenWidth * 0.5, 0.003, 0);
    this.kitchenOverlay.visible = false;
    this.scene.add(this.kitchenOverlay);

    // Resize observer keeps viewport razor-sharp at any desktop aspect ratio
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    // Pre-compile shaders on real GPUs to prevent first-shot hitch
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.lastTickTime = performance.now();
    this.startLoop();
  }

  public getDomElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  public setFeltTheme(themeId: FeltThemeId): void {
    this.tableBuilt.setTheme(FELT_THEMES[themeId]);
  }

  /** Converts client pointer coordinates to table-plane (X, Z) world coordinates */
  public screenToTable(clientX: number, clientY: number): Vec2 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.feltPlane, this.intersectOut);
    if (!hit) return null;
    return { x: hit.x, z: hit.z };
  }

  private async setupEnvironment(): Promise<void> {
    try {
      const { RoomEnvironment } = await import('three/examples/jsm/environments/RoomEnvironment.js');
      if (this.disposed) return;
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      this.scene.environment = envTex;
      pmrem.dispose();
    } catch {
      // Fallback safely to direct lighting if module unavailable
    }
  }

  private setupLighting(): void {
    // Cool ambient sky/ground bounce for contrast against the warm table lamp
    const hemi = new THREE.HemisphereLight('#c8daf0', '#241b16', 0.58);
    this.scene.add(hemi);

    // Warm primary overhead billiard lamp light casting tight shadows onto the felt
    const key = new THREE.DirectionalLight('#fff4de', 2.15);
    key.position.set(0.35, 3.8, 0.9);
    key.castShadow = !this.isSoftwareGl;
    key.shadow.mapSize.width = 2048;
    key.shadow.mapSize.height = 2048;
    key.shadow.camera.left = -1.9;
    key.shadow.camera.right = 1.9;
    key.shadow.camera.top = 1.3;
    key.shadow.camera.bottom = -1.3;
    key.shadow.camera.near = 1.0;
    key.shadow.camera.far = 7.5;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.015;
    this.scene.add(key);

    // Soft cool fill light opposite the key to illuminate ball numbers on the shaded side
    const fill = new THREE.DirectionalLight('#a9c4e6', 0.55);
    fill.position.set(-2.2, 2.0, -1.6);
    this.scene.add(fill);

    // Overhead table pool spotlights for rich glossy specular reflections on balls
    const lampL = new THREE.PointLight('#fff1d6', 2.8, 6.5, 1.8);
    lampL.position.set(-0.62, 1.48, 0);
    this.scene.add(lampL);

    const lampR = new THREE.PointLight('#fff1d6', 2.8, 6.5, 1.8);
    lampR.position.set(0.62, 1.48, 0);
    this.scene.add(lampR);
  }

  private updateCameraTarget(mode: CameraMode, width: number, height: number): void {
    const aspect = Math.max(0.6, width / Math.max(1, height));
    // Auto-pull back gracefully on narrower screens so the entire table + cushions stay visible
    const zoomFactor = aspect < 1.55 ? 1.55 / aspect : 1.0;
    if (mode === 'overhead') {
      this.targetCamPos.set(0, 3.05 * zoomFactor, 0.001);
      this.camLookTarget.set(0, 0, 0);
    } else {
      // Classic elevated 2.5D competitive perspective
      this.targetCamPos.set(0, 2.55 * zoomFactor, 1.42 * zoomFactor);
      this.camLookTarget.set(0, -0.02, 0.04);
    }
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.updateCameraTarget(this.currentCamMode, width, height);
  }

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.onContextLost?.();
  };

  private handleContextRestored = (): void => {
    this.onContextRestored?.();
  };

  private startLoop(): void {
    const afterDraw = (cb: () => void) => {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      if (!sync) {
        this.frameId = window.setTimeout(cb, 80);
        return;
      }
      gl.flush();
      const poll = () => {
        if (this.disposed) {
          gl.deleteSync(sync);
          return;
        }
        const status = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (status === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          this.frameId = window.setTimeout(cb, 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (this.disposed) return;
      const now = performance.now();
      const rawDt = (now - this.lastTickTime) / 1000;
      this.lastTickTime = now;
      const dt = Math.min(0.05, Math.max(0.001, rawDt));

      const state = this.onFrameTick(dt);
      this.applyStateToScene(state, dt);
      this.renderer.render(this.scene, this.camera);

      if (this.isSoftwareGl) {
        afterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };

    if (this.isSoftwareGl) {
      this.frameId = window.setTimeout(tick, 16);
    } else {
      this.frameId = requestAnimationFrame(tick);
    }
  }

  private applyStateToScene(state: SceneRenderState, dt: number): void {
    // Smoothly damp camera when switching between 2.5D and overhead
    if (state.cameraMode !== this.currentCamMode) {
      this.currentCamMode = state.cameraMode;
      this.updateCameraTarget(
        state.cameraMode,
        this.container.clientWidth,
        this.container.clientHeight,
      );
    }
    this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, this.targetCamPos.x, 7, dt);
    this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, this.targetCamPos.y, 7, dt);
    this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, this.targetCamPos.z, 7, dt);
    this.camera.lookAt(this.camLookTarget);

    // Sync ball positions, pocket sink depth, rolling quaternions, and contact shadows
    for (const ball of state.balls) {
      const mesh = this.ballMeshes.get(ball.id);
      const shadow = this.ballShadows.get(ball.id);
      if (!mesh || !shadow) continue;

      const visible = !ball.pocketed || ball.sinkProgress < 0.99;
      mesh.visible = visible;
      shadow.visible = !ball.pocketed;

      if (visible) {
        mesh.position.set(ball.pos.x, this.ballRadius + ball.y, ball.pos.z);
        mesh.quaternion.set(
          ball.orientation.x,
          ball.orientation.y,
          ball.orientation.z,
          ball.orientation.w,
        );
      }
      if (!ball.pocketed) {
        shadow.position.set(ball.pos.x + 0.004, 0.0016, ball.pos.z + 0.005);
      }
    }

    // Ball-in-hand indicator
    this.kitchenOverlay.visible = state.placingCue && state.kitchenOnly;
    if (state.placingCue) {
      this.placementRing.visible = true;
      this.placementRing.position.set(state.cuePlacementPos.x, 0.006, state.cuePlacementPos.z);
      (this.placementRing.material as THREE.MeshBasicMaterial).color.set(
        state.isCuePlacementValid ? '#f2c14e' : '#ef4444',
      );
    } else {
      this.placementRing.visible = false;
    }

    // Cue stick positioning & live pullback animation
    const cueBall = state.balls.find((b) => b.id === 0 && !b.pocketed);
    if (state.showCue && cueBall && !state.placingCue) {
      this.cuePivot.visible = true;
      const dir = state.aimDirection;
      const angle = Math.atan2(dir.z, dir.x);
      const targetPull = state.isCharging
        ? 0.065 + state.power * 0.24
        : 0.048 + state.power * 0.045;
      this.displayedPullback = THREE.MathUtils.damp(this.displayedPullback, targetPull, 18, dt);

      this.cuePivot.position.set(
        cueBall.pos.x - dir.x * this.displayedPullback,
        this.ballRadius * 1.15,
        cueBall.pos.z - dir.z * this.displayedPullback,
      );
      this.cuePivot.rotation.y = -angle;
    } else {
      this.cuePivot.visible = false;
      this.displayedPullback = 0.05;
    }

    // Aiming guide lines
    const preview = state.aimPreview;
    if (state.showCue && preview && !state.placingCue) {
      this.aimGroup.visible = true;
      const lineY = 0.006;

      this.aimLinePositions[0] = preview.origin.x;
      this.aimLinePositions[1] = lineY;
      this.aimLinePositions[2] = preview.origin.z;
      this.aimLinePositions[3] = preview.impactPoint.x;
      this.aimLinePositions[4] = lineY;
      this.aimLinePositions[5] = preview.impactPoint.z;
      this.aimLine.geometry.attributes.position.needsUpdate = true;
      this.aimLine.computeLineDistances();

      if (preview.hitKind === 'ball' || preview.hitKind === 'cushion') {
        this.ghostBallMesh.visible = true;
        this.ghostBallMesh.position.set(preview.impactPoint.x, 0.005, preview.impactPoint.z);
        (this.ghostBallMesh.material as THREE.MeshBasicMaterial).color.set(
          preview.hitKind === 'ball' ? '#ffffff' : '#cbd5e1',
        );
      } else {
        this.ghostBallMesh.visible = false;
      }

      if (preview.hitKind === 'ball' && preview.objectBallDir && preview.hitBallId !== null) {
        const hitBall = state.balls.find((b) => b.id === preview.hitBallId);
        if (hitBall) {
          this.objectLine.visible = true;
          const objLen = 0.34;
          this.objectLinePositions[0] = hitBall.pos.x;
          this.objectLinePositions[1] = lineY;
          this.objectLinePositions[2] = hitBall.pos.z;
          this.objectLinePositions[3] = hitBall.pos.x + preview.objectBallDir.x * objLen;
          this.objectLinePositions[4] = lineY;
          this.objectLinePositions[5] = hitBall.pos.z + preview.objectBallDir.z * objLen;
          this.objectLine.geometry.attributes.position.needsUpdate = true;
        } else {
          this.objectLine.visible = false;
        }
      } else {
        this.objectLine.visible = false;
      }

      if (preview.cueDeflectDir && preview.cueDeflectLength > 0.02) {
        this.deflectLine.visible = true;
        this.deflectLinePositions[0] = preview.impactPoint.x;
        this.deflectLinePositions[1] = lineY;
        this.deflectLinePositions[2] = preview.impactPoint.z;
        this.deflectLinePositions[3] =
          preview.impactPoint.x + preview.cueDeflectDir.x * preview.cueDeflectLength;
        this.deflectLinePositions[4] = lineY;
        this.deflectLinePositions[5] =
          preview.impactPoint.z + preview.cueDeflectDir.z * preview.cueDeflectLength;
        this.deflectLine.geometry.attributes.position.needsUpdate = true;
        this.deflectLine.computeLineDistances();
      } else {
        this.deflectLine.visible = false;
      }
    } else {
      this.aimGroup.visible = false;
    }
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);

    this.tableBuilt.dispose();
    this.cueStick.dispose();
    this.sharedBallGeo.dispose();
    this.sharedShadowGeo.dispose();
    this.shadowTex.dispose();
    for (const tex of this.ballTextures) tex.dispose();
    this.ballMeshes.forEach((m) => (m.material as THREE.Material).dispose());
    this.ballShadows.forEach((m) => (m.material as THREE.Material).dispose());

    if (this.scene.environment) {
      this.scene.environment.dispose();
    }
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
