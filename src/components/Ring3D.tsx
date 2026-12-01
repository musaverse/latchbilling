import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion, useTweenList } from '../lib/motion';

export interface RingPart {
  key: string;
  label: string;
  value: number;
  color: string;
}

type Three = typeof import('three');

const TAU = Math.PI * 2;
const R_OUT = 1.5;
const R_IN = 1.02;
const DEPTH = 0.26;
const TILT = 0.95; // radians the ring leans back when it opens up
const LIFT = 0.42; // how far the chosen piece rises
const OUT = 0.14; // and how far it slides outward

function webglOk(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

/**
 * The month's money as a ring. Flat at rest, like a drawing on the page; when you point at it
 * (or at a figure beside it) it leans back into 3D and the chosen piece lifts out.
 * Drawn with three.js, loaded only for this view. Falls back to a flat SVG ring without WebGL.
 */
export function Ring3D({ parts, active, onActive }: { parts: RingPart[]; active: string | null; onActive: (key: string | null) => void }) {
  const values = useTweenList(parts.map((p) => Math.max(0, p.value)));
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<{ update: (v: number[], colors: string[]) => void; setActive: (i: number) => void; setOpen: (o: boolean) => void; dispose: () => void } | null>(null);
  const [mode, setMode] = useState<'loading' | '3d' | 'flat'>(() => (webglOk() ? 'loading' : 'flat'));
  const [hovering, setHovering] = useState(false);
  const keys = useRef(parts.map((p) => p.key));
  keys.current = parts.map((p) => p.key);
  const onActiveRef = useRef(onActive);
  onActiveRef.current = onActive;

  // Build the scene once.
  useEffect(() => {
    if (mode !== 'loading' || !host.current) return;
    let alive = true;
    import('three')
      .then((THREE) => {
        if (!alive || !host.current) return;
        api.current = buildScene(THREE, host.current, (i) => onActiveRef.current(i < 0 ? null : keys.current[i]));
        setMode('3d');
      })
      .catch(() => alive && setMode('flat'));
    return () => {
      alive = false;
      api.current?.dispose();
      api.current = null;
    };
  }, []);

  useEffect(() => {
    api.current?.update(values, parts.map((p) => p.color));
  }, [mode, values, parts]);

  const activeIdx = parts.findIndex((p) => p.key === active);
  useEffect(() => {
    api.current?.setActive(activeIdx);
    api.current?.setOpen(activeIdx >= 0 || hovering);
  }, [mode, activeIdx, hovering]);

  if (mode === 'flat') return <FlatRing parts={parts} values={values} active={active} onActive={onActive} />;
  return (
    <div
      className="r3d"
      ref={host}
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHovering(true)}
      onPointerLeave={(e) => {
        // On touch a tap ends with "leave": keep the tapped piece up until the next tap.
        if (e.pointerType !== 'mouse') return;
        setHovering(false);
        onActive(null);
      }}
    />
  );
}

function buildScene(THREE: Three, el: HTMLElement, pick: (i: number) => void) {
  const reduce = prefersReducedMotion();
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  el.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 50);
  const DIST = 8.2;

  scene.add(new THREE.HemisphereLight(0xffffff, 0xb7c2b3, 2.1));
  const key = new THREE.DirectionalLight(0xffffff, 1.5);
  key.position.set(-3, -4, 6);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xe9fff0, 0.6);
  rim.position.set(4, 3, 2);
  scene.add(rim);

  // Soft contact shadow under the ring.
  const shadowTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(64, 64, 10, 64, 64, 64);
    grad.addColorStop(0, 'rgba(17,19,17,0.28)');
    grad.addColorStop(1, 'rgba(17,19,17,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  })();
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 4.4), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0 }));
  shadow.position.z = -0.45;

  // The ring lies in its own plane; opening it tips that plane back (rotation about X).
  const tiltGroup = new THREE.Group();
  scene.add(tiltGroup);
  tiltGroup.add(shadow);
  const ring = new THREE.Group();
  tiltGroup.add(ring);
  camera.position.set(0, 0, DIST);
  camera.lookAt(0, 0, 0);

  interface Piece {
    mesh: import('three').Mesh;
    mat: import('three').MeshStandardMaterial;
    base: import('three').Color;
    mid: number;
    lift: number;
    fade: number;
  }
  const paper = new THREE.Color('#f3f5f1');
  let pieces: Piece[] = [];
  let active = -1;
  let open = 0;
  let openTarget = 0;
  let raf = 0;
  let width = 1;
  let height = 1;

  const sector = (a0: number, a1: number) => {
    const s = new THREE.Shape();
    const steps = Math.max(2, Math.ceil(((a1 - a0) / TAU) * 96));
    for (let i = 0; i <= steps; i++) {
      const a = a0 + ((a1 - a0) * i) / steps;
      const p = [R_OUT * Math.sin(a), R_OUT * Math.cos(a)] as const;
      if (i === 0) s.moveTo(p[0], p[1]);
      else s.lineTo(p[0], p[1]);
    }
    for (let i = steps; i >= 0; i--) {
      const a = a0 + ((a1 - a0) * i) / steps;
      s.lineTo(R_IN * Math.sin(a), R_IN * Math.cos(a));
    }
    s.closePath();
    const geo = new THREE.ExtrudeGeometry(s, { depth: DEPTH, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.02, bevelSegments: 2, curveSegments: 1 });
    geo.translate(0, 0, -DEPTH);
    return geo;
  };

  const update = (values: number[], colors: string[]) => {
    const total = values.reduce((s, v) => s + v, 0);
    pieces.forEach((p) => {
      ring.remove(p.mesh);
      p.mesh.geometry.dispose();
      p.mat.dispose();
    });
    const prevLift = pieces.map((p) => p.lift);
    const prevFade = pieces.map((p) => p.fade);
    pieces = [];
    if (total <= 0) return kick();
    const gap = 0.018;
    let a = 0;
    values.forEach((v, i) => {
      const share = v / total;
      const a0 = a + gap / 2;
      const a1 = a + share * TAU - gap / 2;
      a += share * TAU;
      const base = new THREE.Color(colors[i]);
      const mat = new THREE.MeshStandardMaterial({ color: base.clone(), roughness: 0.6, metalness: 0.02 });
      if (a1 - a0 <= 0.002) {
        pieces.push({ mesh: new THREE.Mesh(new THREE.BufferGeometry(), mat), mat, base, mid: 0, lift: 0, fade: 0 });
        return;
      }
      const mesh = new THREE.Mesh(sector(a0, a1), mat);
      mesh.userData.index = i;
      ring.add(mesh);
      pieces.push({ mesh, mat, base, mid: (a0 + a1) / 2, lift: prevLift[i] ?? 0, fade: prevFade[i] ?? 0 });
    });
    kick();
  };

  const resize = () => {
    width = Math.max(1, el.clientWidth);
    height = Math.max(1, el.clientHeight);
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = `${width}px`;
    renderer.domElement.style.height = `${height}px`;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    kick();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(el);

  const ray = new THREE.Raycaster();
  const ptr = new THREE.Vector2();
  const onMove = (e: PointerEvent) => {
    const r = renderer.domElement.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    const hit = ray.intersectObjects(ring.children, false)[0];
    pick(hit ? (hit.object.userData.index as number) : -1);
  };
  renderer.domElement.addEventListener('pointermove', onMove);
  renderer.domElement.addEventListener('pointerdown', onMove);

  const frame = () => {
    raf = 0;
    const k = reduce ? 1 : 0.14;
    open += (openTarget - open) * k;
    let moving = Math.abs(openTarget - open) > 0.001;
    pieces.forEach((p, i) => {
      const target = i === active ? 1 : 0;
      p.lift += (target - p.lift) * (reduce ? 1 : 0.16);
      if (Math.abs(target - p.lift) > 0.001) moving = true;
      p.mesh.position.set(Math.sin(p.mid) * OUT * p.lift, Math.cos(p.mid) * OUT * p.lift, LIFT * p.lift);
      // The others step back by paling towards the paper, staying solid.
      const fadeTarget = active >= 0 && i !== active ? 1 : 0;
      p.fade += (fadeTarget - p.fade) * (reduce ? 1 : 0.16);
      if (Math.abs(fadeTarget - p.fade) > 0.001) moving = true;
      p.mat.color.copy(p.base).lerp(paper, 0.62 * p.fade);
      p.mat.emissive.setRGB(0.06 * p.lift, 0.09 * p.lift, 0.06 * p.lift);
    });
    // Flat (facing you) when closed; tipped back and turned a little when open.
    tiltGroup.rotation.x = -TILT * open;
    ring.rotation.z = 0.3 * open;
    tiltGroup.position.y = -0.18 * open;
    (shadow.material as import('three').MeshBasicMaterial).opacity = open;
    renderer.render(scene, camera);
    if (moving) raf = requestAnimationFrame(frame);
  };
  function kick() {
    if (!raf) raf = requestAnimationFrame(frame);
  }

  resize();
  return {
    update,
    setActive: (i: number) => {
      active = i;
      kick();
    },
    setOpen: (o: boolean) => {
      openTarget = o ? 1 : 0;
      kick();
    },
    dispose: () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('pointerdown', onMove);
      pieces.forEach((p) => {
        p.mesh.geometry.dispose();
        p.mat.dispose();
      });
      shadow.geometry.dispose();
      shadowTex.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

/** Flat SVG ring for browsers without WebGL. */
function FlatRing({ parts, values, active, onActive }: { parts: RingPart[]; values: number[]; active: string | null; onActive: (k: string | null) => void }) {
  const total = values.reduce((s, v) => s + v, 0);
  const c = 170;
  const r1 = 150;
  const r0 = 102;
  let a = 0;
  return (
    <svg viewBox="0 0 340 340" className="r3d r3d-flat" role="img" aria-label={parts.map((p) => p.label).join(', ')}>
      {parts.map((p, i) => {
        const share = total > 0 ? values[i] / total : 0;
        const a0 = a + 0.008;
        const a1 = a + share * TAU - 0.008;
        a += share * TAU;
        if (a1 <= a0) return null;
        const large = a1 - a0 > Math.PI ? 1 : 0;
        const pt = (r: number, t: number) => `${c + r * Math.sin(t)},${c - r * Math.cos(t)}`;
        const mid = (a0 + a1) / 2;
        const on = active === p.key;
        return (
          <path
            key={p.key}
            d={`M${pt(r1, a0)} A${r1},${r1} 0 ${large} 1 ${pt(r1, a1)} L${pt(r0, a1)} A${r0},${r0} 0 ${large} 0 ${pt(r0, a0)} Z`}
            fill={p.color}
            opacity={active && !on ? 0.5 : 1}
            style={{ transform: on ? `translate(${Math.sin(mid) * 7}px, ${-Math.cos(mid) * 7}px)` : undefined, transition: 'transform .3s, opacity .3s' }}
            onPointerEnter={() => onActive(p.key)}
            onPointerLeave={() => onActive(null)}
          />
        );
      })}
    </svg>
  );
}
