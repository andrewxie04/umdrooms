// src/components/map3d/scene/controls.ts
//
// Map-style camera controls for the campus scene. Spherical rig around a
// ground target: theta = bearing of the view direction (radians, clockwise
// from north), phi = polar angle from +y (0 = top-down), distance in meters.
//
// - left-drag / 1-finger: screen-space pan
// - wheel: zoom toward cursor
// - right-drag or ctrl/meta-drag: rotate + pitch
// - 2-finger: pan + pinch zoom around midpoint; deliberate twist rotates
// - exponential damping; pan clamped to campus +/-panBound, distance and
//   polar clamped; flyTo tween (easeMapGlide) cancelled by pointer input.
//
import * as THREE from 'three';

export interface CameraPose {
  /** Target east offset (meters). */
  x: number;
  /** Target south offset (meters). */
  z: number;
  /** Camera-target distance (meters). */
  distance: number;
  /** Bearing of view direction (radians, clockwise from north). */
  theta: number;
  /** Polar angle from +y (radians). */
  phi: number;
}

export interface MapControlsOptions {
  minDistance: number;
  maxDistance: number;
  minPhi: number;
  maxPhi: number;
  /** Square clamp for the pan target, +/- meters around the campus center. */
  panBound: number;
}

const DAMPING = 10.5; // 1/s exponential approach toward the goal pose
const EPS_PAN = 0.05;
const EPS_DISTANCE = 0.05;
const EPS_ANGLE = 1e-4;
const ROTATE_SPEED = 0.0038; // rad per px
const PITCH_SPEED = 0.0026; // rad per px — full pitch range ≈ 440 px of drag, not ~220
const WHEEL_SPEED = 0.0012; // zoom factor per wheel px
// Browser and trackpad wheel events vary widely in size. Bound each event so
// one fast swipe cannot jump from the overview into a building facade.
const MAX_WHEEL_DELTA = 240;
const MIN_PINCH_SPAN = 24; // very close fingers have an unstable angle
const TWIST_THRESHOLD = THREE.MathUtils.degToRad(5);
const MAX_TWIST_STEP = Math.PI / 4; // reject pointer swaps / crossings
const MIN_EFFECTIVE_PHI = 0.02; // avoids a degenerate straight-down lookAt
const CHILD_DRAG_CAPTURE_PX = 6; // wait for small drag before capturing child marker taps

function easeMapGlide(t: number): number {
  // Blend C² quintic smootherstep with half-cosine: zero velocity and gentle
  // acceleration at takeoff/landing without an overly fast midpoint rush.
  const smoother = t * t * t * (t * (t * 6 - 15) + 10);
  const sine = 0.5 - 0.5 * Math.cos(Math.PI * t);
  return 0.45 * smoother + 0.55 * sine;
}

interface PinchMetrics {
  dist: number;
  angle: number;
  midX: number;
  midY: number;
}

export class MapControls {
  private camera: THREE.PerspectiveCamera;
  private dom: HTMLElement;
  private opts: MapControlsOptions;
  private cur: CameraPose = { x: 0, z: 0, distance: 1900, theta: 0, phi: 0.49 };
  private goal: CameraPose = { ...this.cur };
  private tween: { t: number; dur: number; arcBoost: number; from: CameraPose; to: CameraPose } | null = null;
  private pointers = new Map<number, { x: number; y: number; startX: number; startY: number; captured: boolean }>();
  private mode: 'none' | 'pan' | 'rotate' | 'pinch' = 'none';
  private pinchPrev: PinchMetrics | null = null;
  private pinchScratchA: PinchMetrics = { dist: 0, angle: 0, midX: 0, midY: 0 };
  private pinchScratchB: PinchMetrics = { dist: 0, angle: 0, midX: 0, midY: 0 };
  private usePinchA = true;
  private twistPending = 0;
  private twisting = false;
  private raycaster = new THREE.Raycaster();
  private scratchNdc = new THREE.Vector2();
  private scratchGroundA = new THREE.Vector3();
  private scratchGroundB = new THREE.Vector3();
  private cachedRect: { left: number; top: number; width: number; height: number } | null = null;
  private rectDirty = true;
  private resizeObserver: ResizeObserver | null = null;
  private onWindowResize = (): void => {
    this.rectDirty = true;
  };
  private poseVersion = 0;
  private disposed = false;

  constructor(camera: THREE.PerspectiveCamera, dom: HTMLElement, opts: MapControlsOptions) {
    this.camera = camera;
    this.dom = dom;
    this.opts = opts;

    if (typeof ResizeObserver !== 'undefined' && typeof Element !== 'undefined' && dom instanceof Element) {
      this.resizeObserver = new ResizeObserver(() => {
        this.rectDirty = true;
      });
      this.resizeObserver.observe(dom);
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', this.onWindowResize);
    }

    this.dom.addEventListener('pointerdown', this.handlePointerDown);
    this.dom.addEventListener('pointermove', this.handlePointerMove);
    this.dom.addEventListener('pointerup', this.handlePointerUp);
    this.dom.addEventListener('pointercancel', this.handlePointerUp);
    this.dom.addEventListener('lostpointercapture', this.handlePointerUp);
    this.dom.addEventListener('wheel', this.handleWheel, { passive: false });
    this.dom.addEventListener('contextmenu', this.handleContextMenu);
  }

  // -- public API ------------------------------------------------------------

  /** Instantly sets the pose (missing fields keep current values). */
  setPose(partial: Partial<CameraPose>): void {
    this.tween = null;
    const next = { ...this.cur, ...partial };
    next.x = this.clampPan(next.x);
    next.z = this.clampPan(next.z);
    next.distance = this.clampDistance(next.distance);
    next.phi = this.clampPhi(next.phi);
    this.cur = { ...next };
    this.goal = { ...next };
    this.poseVersion++;
  }

  /** Allocation-free counter incremented whenever the camera pose changes. */
  getPoseVersion(): number {
    return this.poseVersion;
  }

  /** QA/telemetry snapshot of the current (post-damping) pose. */
  getPose(): CameraPose {
    return { ...this.cur };
  }

  /** Allocation-free copy of the current (post-damping) pose into `out`. */
  getPoseInto(out: CameraPose): CameraPose {
    out.x = this.cur.x;
    out.z = this.cur.z;
    out.distance = this.cur.distance;
    out.theta = this.cur.theta;
    out.phi = this.cur.phi;
    return out;
  }

  /** Lets the renderer keep gestures smooth and slow ambient frames at rest. */
  isMoving(): boolean {
    return this.tween !== null || this.pointers.size > 0 ||
      Math.abs(this.goal.x - this.cur.x) > EPS_PAN ||
      Math.abs(this.goal.z - this.cur.z) > EPS_PAN ||
      Math.abs(this.goal.distance - this.cur.distance) > EPS_DISTANCE ||
      Math.abs(this.goal.theta - this.cur.theta) > EPS_ANGLE ||
      Math.abs(this.goal.phi - this.cur.phi) > EPS_ANGLE;
  }

  /** Pending pose, including any active zoom animation. */
  getGoalPose(): CameraPose {
    return { ...this.goal };
  }

  /** Starts a smooth C² easeMapGlide tween toward the target pose. When durationMs
   * is omitted, duration scales organically with travel distance and bearing sweep. */
  flyTo(partial: Partial<CameraPose>, durationMs?: number): void {
    const to: CameraPose = { ...this.goal };
    if (partial.x != null) to.x = this.clampPan(partial.x);
    if (partial.z != null) to.z = this.clampPan(partial.z);
    if (partial.distance != null) to.distance = this.clampDistance(partial.distance);
    if (partial.phi != null) to.phi = this.clampPhi(partial.phi);
    if (partial.theta != null) {
      // shortest angular path from the current bearing
      const d = THREE.MathUtils.euclideanModulo(
        partial.theta - this.cur.theta + Math.PI,
        Math.PI * 2,
      ) - Math.PI;
      to.theta = this.cur.theta + d;
    }
    const horizDist = Math.hypot(to.x - this.cur.x, to.z - this.cur.z);
    const dTheta = Math.abs(to.theta - this.cur.theta);
    const dLogDist = Math.abs(Math.log(to.distance / Math.max(1, this.cur.distance)));
    const adaptiveMs = THREE.MathUtils.clamp(
      1250
        + Math.min(600, horizDist * 0.85)
        + Math.min(320, dTheta * 165)
        + Math.min(280, dLogDist * 185),
      1250,
      2100,
    );
    const durMs = durationMs ?? adaptiveMs;
    const arcBoost = horizDist > 160 && Math.max(this.cur.distance, to.distance) < 680
      ? Math.min(0.46, (horizDist - 160) / 1350)
      : 0;
    this.tween = {
      t: 0,
      dur: Math.max(0.001, durMs / 1000),
      arcBoost,
      from: { ...this.cur },
      to,
    };
    this.goal = { ...to };
  }

  cancelTween(): void {
    if (!this.tween) return;
    this.tween = null;
    this.goal = { ...this.cur };
  }

  /** Step zoom around the current map center. Repeated button presses use the
   * pending goal, so taps during the animation accumulate predictably. */
  zoomBy(factor: number): void {
    if (!Number.isFinite(factor) || factor <= 0) return;
    this.flyTo({ distance: this.zoomDistance(factor) }, 380);
  }

  /** Keep a button zoom moving in the direction the user tapped even if a
   * longer building-focus flight currently has an opposing distance target. */
  zoomDistance(factor: number): number {
    const baseline = factor < 1
      ? Math.min(this.cur.distance, this.goal.distance)
      : Math.max(this.cur.distance, this.goal.distance);
    return this.clampDistance(baseline * factor);
  }

  /**
   * Advances damping/tween. Returns true when the pose changed this frame
   * (caller should re-apply to the camera and render).
   */
  update(dt: number): boolean {
    if (this.tween) {
      this.tween.t += dt;
      const p = Math.min(1, this.tween.t / this.tween.dur);
      const e = easeMapGlide(p);
      const { from, to, arcBoost } = this.tween;
      this.cur.x = THREE.MathUtils.lerp(from.x, to.x, e);
      this.cur.z = THREE.MathUtils.lerp(from.z, to.z, e);
      const arcSin = arcBoost > 0 ? Math.sin(Math.PI * p) : 0;
      this.cur.distance = from.distance * Math.pow(to.distance / from.distance, e)
        * (arcBoost > 0 ? Math.exp(arcBoost * arcSin * arcSin) : 1);
      this.cur.theta = THREE.MathUtils.lerp(from.theta, to.theta, e);
      this.cur.phi = THREE.MathUtils.lerp(from.phi, to.phi, e);
      if (p >= 1) {
        this.cur = { ...to };
        this.tween = null;
      }
      this.poseVersion++;
      return true;
    }
    const t = 1 - Math.exp(-dt * DAMPING);
    let moving = this.approach('x', t, EPS_PAN);
    moving = this.approach('z', t, EPS_PAN) || moving;
    moving = this.approachDistance(t) || moving;
    moving = this.approach('theta', t, EPS_ANGLE) || moving;
    moving = this.approach('phi', t, EPS_ANGLE) || moving;
    if (moving) this.poseVersion++;
    return moving;
  }

  /** Positions the camera from the current pose (call after update()). */
  applyToCamera(): void {
    const { x, z, distance, theta } = this.cur;
    const phi = Math.max(this.cur.phi, MIN_EFFECTIVE_PHI);
    const sinPhi = Math.sin(phi);
    // A fixed 30m near plane wastes depth precision at the campus overview
    // and clips close facades at the minimum zoom. Scale it with the camera's
    // target distance so roof and trim layers stay stable while zooming.
    const near = Math.max(4, distance * 0.12);
    if (Math.abs(this.camera.near - near) > 0.01) {
      this.camera.near = near;
      this.camera.updateProjectionMatrix();
    }
    // view direction (horizontal) = (sin theta, -cos theta); camera sits opposite.
    this.camera.position.set(
      x - Math.sin(theta) * distance * sinPhi,
      distance * Math.cos(phi),
      z + Math.cos(theta) * distance * sinPhi,
    );
    this.camera.lookAt(x, 0, z);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('resize', this.onWindowResize);
    }
    this.dom.removeEventListener('pointerdown', this.handlePointerDown);
    this.dom.removeEventListener('pointermove', this.handlePointerMove);
    this.dom.removeEventListener('pointerup', this.handlePointerUp);
    this.dom.removeEventListener('pointercancel', this.handlePointerUp);
    this.dom.removeEventListener('lostpointercapture', this.handlePointerUp);
    this.dom.removeEventListener('wheel', this.handleWheel);
    this.dom.removeEventListener('contextmenu', this.handleContextMenu);
    this.pointers.clear();
  }

  // -- internals ---------------------------------------------------------------

  private approach(key: keyof CameraPose, t: number, eps: number): boolean {
    const delta = this.goal[key] - this.cur[key];
    if (Math.abs(delta) < eps) {
      const changed = this.cur[key] !== this.goal[key];
      this.cur[key] = this.goal[key];
      return changed;
    }
    this.cur[key] += delta * t;
    return true;
  }

  private approachDistance(t: number): boolean {
    const delta = this.goal.distance - this.cur.distance;
    if (Math.abs(delta) < EPS_DISTANCE) {
      const changed = this.cur.distance !== this.goal.distance;
      this.cur.distance = this.goal.distance;
      return changed;
    }
    this.cur.distance = this.cur.distance * Math.pow(this.goal.distance / this.cur.distance, t);
    return true;
  }

  private clampDistance(d: number): number {
    return THREE.MathUtils.clamp(d, this.opts.minDistance, this.opts.maxDistance);
  }

  private clampPhi(p: number): number {
    return THREE.MathUtils.clamp(p, this.opts.minPhi, this.opts.maxPhi);
  }

  private clampPan(v: number): number {
    return THREE.MathUtils.clamp(v, -this.opts.panBound, this.opts.panBound);
  }

  /**
   * Ground-anchored pan: the world point under the cursor follows the cursor
   * exactly, at any pitch. Raycasts the ground plane at the previous and
   * current cursor positions with the SAME camera and shifts the target by
   * the world delta. (The old frustum-height meters-per-pixel approximation
   * was only valid top-down and felt broken at high pitch.)
   */
  private panTo(prevClientX: number, prevClientY: number, clientX: number, clientY: number): void {
    const before = this.groundPoint(prevClientX, prevClientY, this.scratchGroundA);
    const after = this.groundPoint(clientX, clientY, this.scratchGroundB);
    if (!before || !after) return;
    this.goal.x = this.clampPan(this.goal.x - (after.x - before.x));
    this.goal.z = this.clampPan(this.goal.z - (after.z - before.z));
  }

  /** Changes distance while anchoring the ground point under the cursor. */
  private zoomTo(rawDistance: number, clientX: number, clientY: number): void {
    // Anchor math must use the GOAL pose consistently: during continuous
    // scrolling the rendered camera (cur) lags behind, so a cur-based ratio
    // compounds anchor drift into a visible wobble.
    const distance = this.clampDistance(rawDistance);
    const ratio = distance / this.goal.distance;
    const ground = this.groundPoint(clientX, clientY, this.scratchGroundA);
    if (ground) {
      this.goal.x = this.clampPan(this.goal.x + (ground.x - this.goal.x) * (1 - ratio));
      this.goal.z = this.clampPan(this.goal.z + (ground.z - this.goal.z) * (1 - ratio));
    }
    this.goal.distance = distance;
  }

  private getRect(): { left: number; top: number; width: number; height: number } | null {
    if (this.rectDirty || !this.cachedRect) {
      const r = this.dom.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return null;
      this.cachedRect = { left: r.left, top: r.top, width: r.width, height: r.height };
      this.rectDirty = false;
    }
    return this.cachedRect;
  }

  /** Raycasts a client point onto the ground plane y=0; null if it misses. */
  private groundPoint(clientX: number, clientY: number, out: THREE.Vector3): THREE.Vector3 | null {
    const rect = this.getRect();
    if (!rect) return null;
    this.scratchNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -(((clientY - rect.top) / rect.height) * 2 - 1),
    );
    this.raycaster.setFromCamera(this.scratchNdc, this.camera);
    const { origin, direction } = this.raycaster.ray;
    if (direction.y >= -1e-6) return null;
    const t = -origin.y / direction.y;
    if (t <= 0 || t > 20000) return null;
    return out.copy(origin).addScaledVector(direction, t);
  }

  private computePinch(out?: PinchMetrics): PinchMetrics | null {
    const it = this.pointers.values();
    const a = it.next().value;
    const b = it.next().value;
    if (!a || !b) return null;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const target = out ?? { dist: 0, angle: 0, midX: 0, midY: 0 };
    target.dist = Math.hypot(dx, dy);
    target.angle = Math.atan2(dy, dx);
    target.midX = (a.x + b.x) / 2;
    target.midY = (a.y + b.y) / 2;
    return target;
  }

  private resetPinch(): void {
    const buf = this.usePinchA ? this.pinchScratchA : this.pinchScratchB;
    this.usePinchA = !this.usePinchA;
    this.pinchPrev = this.computePinch(buf);
    this.twistPending = 0;
    this.twisting = false;
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (this.disposed) return;
    this.rectDirty = true;
    this.cancelTween(); // user input cancels any flyTo
    if (this.pointers.size === 0) this.goal = { ...this.cur };
    const isDirectTarget =
      e.target == null ||
      e.target === this.dom ||
      (typeof HTMLCanvasElement !== 'undefined' && e.target instanceof HTMLCanvasElement);
    const shouldCaptureNow = isDirectTarget || this.pointers.size >= 1;
    let captured = false;
    if (shouldCaptureNow) {
      for (const [id, ptr] of this.pointers) {
        if (!ptr.captured) {
          try {
            this.dom.setPointerCapture(id);
            ptr.captured = true;
          } catch {
            /* pointer already gone */
          }
        }
      }
      try {
        this.dom.setPointerCapture(e.pointerId);
        captured = true;
      } catch {
        /* pointer already gone */
      }
    }
    this.pointers.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      captured,
    });
    if (this.pointers.size === 1) {
      this.mode = e.button === 2 || e.ctrlKey || e.metaKey ? 'rotate' : 'pan';
    } else {
      this.mode = 'pinch';
      this.resetPinch();
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    const tracked = this.pointers.get(e.pointerId);
    if (!tracked) return;
    if (this.mode === 'pan' && this.pointers.size === 1 && !tracked.captured) {
      if (Math.hypot(e.clientX - tracked.startX, e.clientY - tracked.startY) < CHILD_DRAG_CAPTURE_PX) {
        return;
      }
      try {
        this.dom.setPointerCapture(e.pointerId);
        tracked.captured = true;
      } catch {
        /* pointer already gone */
      }
    }
    const prevX = tracked.x;
    const prevY = tracked.y;
    const dx = e.clientX - prevX;
    const dy = e.clientY - prevY;
    tracked.x = e.clientX;
    tracked.y = e.clientY;

    if (this.mode === 'pan' && this.pointers.size === 1) {
      this.panTo(prevX, prevY, e.clientX, e.clientY);
    } else if (this.mode === 'rotate' && this.pointers.size === 1) {
      this.goal.theta += dx * ROTATE_SPEED;
      this.goal.phi = this.clampPhi(this.goal.phi + dy * PITCH_SPEED);
    } else if (this.mode === 'pinch' && this.pointers.size >= 2 && this.pinchPrev) {
      const buf = this.usePinchA ? this.pinchScratchA : this.pinchScratchB;
      const next = this.computePinch(buf);
      if (!next) return;
      this.usePinchA = !this.usePinchA;
      const previous = this.pinchPrev;
      // Translation should move the map; it must not silently change pitch.
      this.panTo(previous.midX, previous.midY, next.midX, next.midY);
      const angleDelta = Math.atan2(
        Math.sin(next.angle - previous.angle),
        Math.cos(next.angle - previous.angle),
      );
      if (next.dist >= MIN_PINCH_SPAN && previous.dist >= MIN_PINCH_SPAN &&
          Math.abs(angleDelta) <= MAX_TWIST_STEP) {
        const ratio = THREE.MathUtils.clamp(previous.dist / next.dist, 0.75, 4 / 3);
        this.zoomTo(this.goal.distance * ratio, next.midX, next.midY);
        // Ignore the small angle wobble from normal pinching / parallel drags.
        if (this.twisting) {
          this.goal.theta -= angleDelta;
        } else {
          this.twistPending += angleDelta;
          if (Math.abs(this.twistPending) > TWIST_THRESHOLD) {
            this.goal.theta -= this.twistPending - Math.sign(this.twistPending) * TWIST_THRESHOLD;
            this.twisting = true;
          }
        }
      } else {
        // Rebase after fingers cross or become nearly coincident. Never turn
        // a noisy/reversed finger vector into a 180-degree camera movement.
        this.twistPending = 0;
        this.twisting = false;
      }
      this.pinchPrev = next;
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.delete(e.pointerId);
    try {
      if (this.dom.hasPointerCapture(e.pointerId)) this.dom.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    if (this.pointers.size === 0) {
      this.mode = 'none';
      this.pinchPrev = null;
    } else if (this.pointers.size === 1) {
      this.mode = 'pan';
      this.pinchPrev = null;
    } else {
      this.resetPinch(); // the active pair may have changed after a third finger
    }
  };

  private handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.cancelTween();
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16; // lines -> px
    else if (e.deltaMode === 2) dy *= 120; // pages -> px
    dy = THREE.MathUtils.clamp(dy, -MAX_WHEEL_DELTA, MAX_WHEEL_DELTA);
    const speed = e.ctrlKey ? WHEEL_SPEED * 2.6 : WHEEL_SPEED;
    this.zoomTo(this.goal.distance * Math.exp(dy * speed), e.clientX, e.clientY);
  };

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };
}
