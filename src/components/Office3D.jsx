// Văn phòng 3D: chỉ nhân viên đã chấm công vào ca (và chưa chấm công ra) mới xuất hiện.
// Nhân viên mới chấm công sẽ đi từ cửa vào chỗ ngồi; chấm công ra thì đi ra cửa rồi biến mất.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls, Html } from '@react-three/drei';
import * as THREE from 'three';
import { Users, RefreshCw } from 'lucide-react';

const POLL_MS = 20000;
const WALK_SPEED = 1.6;
const SHIRTS = ['#087f8c', '#2f5b86', '#b0352a', '#c27a12', '#6a4c93', '#2a9d8f', '#e07a5f', '#3d5a80'];
const HAIRS = ['#2b2118', '#4a3320', '#1c1c1c', '#7a5230', '#8a8a8a'];
const SKINS = ['#f1c9a5', '#e0a97d', '#c68b5c', '#8d5a3b', '#f6d9bf'];

const rand = (a, b) => a + Math.random() * (b - a);
const hash = str => { let h = 0; for (const c of String(str)) h = (h * 31 + c.codePointAt(0)) >>> 0; return h; };
const pick = (list, h, shift) => list[(h >> shift) % list.length];
const v3 = (x, z) => new THREE.Vector3(x, 0, z);
const hhmm = value => value
  ? new Date(value).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' })
  : '';

function lerpAngle(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Khoảng cách camera và khu phố bao quanh phụ thuộc kích thước phòng để camera không chui vào tòa nhà.
function viewParams(L) {
  const span = Math.max(L.W, L.D * 1.1);
  const gap = 10 + 0.6 * span;
  const emin = Math.min(L.W, L.D) / 2 + gap;
  const maxDist = Math.min(span * 1.6, emin * 0.95);
  const dist = Math.min(span * 1.03, maxDist * 0.97);
  return { span, gap, maxDist, dist };
}

// ───────── Bố cục phòng ─────────
// Bàn xếp thành lưới, giữa các hàng bàn có lối đi; khu nghỉ (sofa, bàn họp, máy nước) nằm phía trước.
function makeLayout(count) {
  const slots = Math.max(count, 6);
  const cols = Math.min(6, Math.max(3, Math.ceil(Math.sqrt(slots * 1.4))));
  const rows = Math.ceil(slots / cols);
  const SX = 2.6, SZ = 3.4, LOUNGE = 6;
  const W = cols * SX + 3.4;
  const rowsDepth = rows * SZ;
  const D = rowsDepth + LOUNGE + 1.2;
  const desks = Array.from({ length: slots }, (_, i) => {
    const r = Math.floor(i / cols), c = i % cols;
    const x = -((cols - 1) * SX) / 2 + c * SX;
    const z = -D / 2 + 2 + r * SZ;
    return { x, z, aisleZ: z + 1.9, chairZ: z + 0.95 };
  });
  const loungeTop = -D / 2 + rowsDepth + 1.3;
  const topZ = loungeTop + 0.3;
  const zl = (loungeTop + D / 2) / 2;
  const cx = W / 2 - 0.8;
  const doorZ = D / 2 - 1.3;
  const approach = topZ + 0.6;
  const sofaLane = W / 2 - 3.3;
  const spots = [
    { pos: v3(-1.4, zl + 0.2), face: Math.PI / 2, sit: false, via: [v3(-1.4, approach)] },
    { pos: v3(1.4, zl + 0.2), face: -Math.PI / 2, sit: false, via: [v3(1.4, approach)] },
    { pos: v3(0, zl - 1.4), face: 0, sit: false, via: [v3(0, approach)] },
    { pos: v3(0, zl + 1.8), face: Math.PI, sit: false, via: [v3(-2.4, approach), v3(-2.4, zl + 1.8)] },
    { pos: v3(-W / 2 + 1.5, zl - 0.6), face: -Math.PI / 2, sit: false, via: [v3(-W / 2 + 1.5, approach)] },
    { pos: v3(W / 2 - 1.1, zl - 0.8), face: -Math.PI / 2, sit: true, via: [v3(sofaLane, approach), v3(sofaLane, zl - 0.8)] },
    { pos: v3(W / 2 - 1.1, zl + 1.2), face: -Math.PI / 2, sit: true, via: [v3(sofaLane, approach), v3(sofaLane, zl + 1.2)] }
  ];
  return { cols, rows, W, D, desks, loungeTop, topZ, zl, cx, doorZ, doorX: -W / 2 + 0.25, entryX: -W / 2 + 2.4, approach, spots, sofaLane };
}

// Đoạn đường từ đường ngang phía trước xuống chỗ ngồi của một bàn.
function laneUp(L, desk) {
  const s = desk.x >= 0 ? 1 : -1;
  return [v3(s * L.cx, L.topZ), v3(s * L.cx, desk.aisleZ), v3(desk.x, desk.aisleZ), v3(desk.x, desk.chairZ)];
}
const routeEnter = (L, desk) => [v3(L.entryX, L.doorZ), v3(L.entryX, L.topZ), ...laneUp(L, desk)];
const routeToSpot = (L, desk, spot) => [...laneUp(L, desk).reverse(), ...spot.via, spot.pos.clone()];
const routeBackToDesk = (L, desk, spot) => [...[...spot.via].reverse(), ...laneUp(L, desk)];
const routeExitFromDesk = (L, desk) => [...laneUp(L, desk).reverse(), v3(L.entryX, L.topZ), v3(L.entryX, L.doorZ), v3(L.doorX, L.doorZ)];
const routeExitFromSpot = (L, spot) => [...[...spot.via].reverse(), v3(L.entryX, L.approach), v3(L.entryX, L.doorZ), v3(L.doorX, L.doorZ)];

// ───────── Đồ nội thất ─────────
function Box({ pos, size, color, rough = 0.8, cast = true, ...rest }) {
  return <mesh position={pos} castShadow={cast} receiveShadow {...rest}>
    <boxGeometry args={size} />
    <meshStandardMaterial color={color} roughness={rough} />
  </mesh>;
}

function Desk({ desk, occupied }) {
  const { x, z, chairZ } = desk;
  return <group>
    <Box pos={[x, 0.72, z]} size={[1.7, 0.07, 0.85]} color="#e9eef0" />
    <Box pos={[x - 0.78, 0.36, z]} size={[0.06, 0.72, 0.75]} color="#9fb2b6" />
    <Box pos={[x + 0.78, 0.36, z]} size={[0.06, 0.72, 0.75]} color="#9fb2b6" />
    <Box pos={[x, 0.95, z - 0.25]} size={[0.62, 0.38, 0.04]} color={occupied ? '#67d4d8' : '#1b2a30'} cast={false} />
    <Box pos={[x, 0.78, z - 0.25]} size={[0.14, 0.1, 0.1]} color="#4b5c61" />
    <Box pos={[x, 0.77, z + 0.12]} size={[0.5, 0.025, 0.16]} color="#cfd8da" cast={false} />
    <group position={[x + 0.62, 0.755, z - 0.12]}>
      <mesh position={[0, 0.12, 0]}><coneGeometry args={[0.09, 0.24, 8]} /><meshStandardMaterial color="#2f7d4a" roughness={0.9} /></mesh>
      <mesh position={[0, 0.26, 0]}><sphereGeometry args={[0.025, 8, 6]} /><meshBasicMaterial color="#ffd34d" toneMapped={false} /></mesh>
    </group>
    <group position={[x, 0, chairZ]}>
      <Box pos={[0, 0.42, 0]} size={[0.5, 0.07, 0.5]} color="#31505a" />
      <Box pos={[0, 0.75, 0.24]} size={[0.5, 0.58, 0.07]} color="#31505a" />
      <Box pos={[0, 0.2, 0]} size={[0.06, 0.4, 0.06]} color="#6b7b80" />
    </group>
  </group>;
}

function Plant({ x, z }) {
  return <group position={[x, 0, z]}>
    <mesh position={[0, 0.25, 0]} castShadow><cylinderGeometry args={[0.25, 0.2, 0.5, 12]} /><meshStandardMaterial color="#c9774f" roughness={0.9} /></mesh>
    <mesh position={[0, 0.85, 0]} castShadow><sphereGeometry args={[0.5, 12, 10]} /><meshStandardMaterial color="#3c8f5a" roughness={0.9} /></mesh>
    <mesh position={[0.2, 1.2, 0.05]} castShadow><sphereGeometry args={[0.32, 10, 8]} /><meshStandardMaterial color="#4aa86c" roughness={0.9} /></mesh>
  </group>;
}

function Lounge({ L }) {
  const { W, zl } = L;
  return <group>
    {/* Bàn họp tròn */}
    <mesh position={[0, 0.72, zl + 0.2]} castShadow receiveShadow><cylinderGeometry args={[0.8, 0.8, 0.07, 28]} /><meshStandardMaterial color="#d9c3a0" roughness={0.6} /></mesh>
    <mesh position={[0, 0.36, zl + 0.2]} castShadow><cylinderGeometry args={[0.09, 0.09, 0.72, 10]} /><meshStandardMaterial color="#6b7b80" /></mesh>
    {/* Sofa */}
    <Box pos={[W / 2 - 1.0, 0.3, zl + 0.2]} size={[0.9, 0.5, 3.0]} color="#2f5b86" />
    <Box pos={[W / 2 - 0.58, 0.7, zl + 0.2]} size={[0.2, 0.7, 3.0]} color="#274c70" />
    <Box pos={[W / 2 - 1.0, 0.58, zl - 1.35]} size={[0.9, 0.3, 0.2]} color="#274c70" />
    <Box pos={[W / 2 - 1.0, 0.58, zl + 1.75]} size={[0.9, 0.3, 0.2]} color="#274c70" />
    {/* Bàn trà */}
    <mesh position={[W / 2 - 2.5, 0.3, zl + 0.2]} castShadow receiveShadow><cylinderGeometry args={[0.4, 0.4, 0.06, 20]} /><meshStandardMaterial color="#e9eef0" roughness={0.5} /></mesh>
    <mesh position={[W / 2 - 2.5, 0.15, zl + 0.2]}><cylinderGeometry args={[0.05, 0.05, 0.3, 8]} /><meshStandardMaterial color="#6b7b80" /></mesh>
    {/* Máy nước */}
    <Box pos={[-W / 2 + 0.7, 0.55, zl - 0.6]} size={[0.45, 1.1, 0.45]} color="#e9eef0" />
    <mesh position={[-W / 2 + 0.7, 1.35, zl - 0.6]} castShadow><cylinderGeometry args={[0.17, 0.17, 0.45, 14]} /><meshStandardMaterial color="#9fe0e6" transparent opacity={0.75} /></mesh>
  </group>;
}

const GARLAND_COLORS = ['#ff4d4d', '#ffd34d', '#4dff88', '#4dc3ff', '#ff8ae2'];

function Window({ x, w, z }) {
  return <group position={[x, 1.7, z]}>
    <mesh><boxGeometry args={[w, 1.3, 0.04]} /><meshStandardMaterial color="#17365a" emissive="#2a5d94" emissiveIntensity={0.7} /></mesh>
    <Box pos={[0, 0.67, 0.03]} size={[w + 0.14, 0.08, 0.08]} color="#f3ece2" cast={false} />
    <Box pos={[0, -0.67, 0.03]} size={[w + 0.14, 0.08, 0.08]} color="#f3ece2" cast={false} />
    <Box pos={[-w / 2 - 0.03, 0, 0.03]} size={[0.08, 1.4, 0.08]} color="#f3ece2" cast={false} />
    <Box pos={[w / 2 + 0.03, 0, 0.03]} size={[0.08, 1.4, 0.08]} color="#f3ece2" cast={false} />
    <Box pos={[0, 0, 0.03]} size={[0.05, 1.3, 0.06]} color="#f3ece2" cast={false} />
    <Box pos={[0, 0, 0.03]} size={[w, 0.05, 0.06]} color="#f3ece2" cast={false} />
  </group>;
}

function Gift({ pos, size, color, ribbon = '#ffd34d', rot = 0 }) {
  return <group position={[pos[0], size / 2, pos[1]]} rotation={[0, rot, 0]}>
    <Box pos={[0, 0, 0]} size={[size, size, size]} color={color} rough={0.5} />
    <Box pos={[0, 0, 0]} size={[size * 1.04, size * 1.04, size * 0.16]} color={ribbon} cast={false} />
    <Box pos={[0, 0, 0]} size={[size * 0.16, size * 1.04, size * 1.04]} color={ribbon} cast={false} />
    <Box pos={[0, size * 0.55, 0]} size={[size * 0.3, size * 0.12, size * 0.3]} color={ribbon} cast={false} />
  </group>;
}

function ChristmasTree({ x, z, s = 1 }) {
  const layers = [[0.35, 0.95, 1.2], [1.15, 0.75, 1.0], [1.8, 0.55, 0.9], [2.4, 0.35, 0.75]];
  const { ornaments, bulbs } = useMemo(() => {
    const r = rng(Math.round(x * 100 + z * 10) + 5);
    const orn = [];
    const colors = ['#d62839', '#ffd34d', '#3a86ff', '#e5e5e5', '#d62839'];
    layers.slice(0, 3).forEach(([base, rad, h], i) => {
      for (let j = 0; j < 7; j++) {
        const f = 0.15 + 0.5 * r();
        const ang = (j / 7) * Math.PI * 2 + i * 0.7 + r() * 0.4;
        const rr = rad * (1 - f) * 1.02;
        orn.push({ p: [Math.cos(ang) * rr, base + f * h, Math.sin(ang) * rr], c: colors[(i * 7 + j) % colors.length] });
      }
    });
    const lights = [];
    for (let i = 0; i < 26; i++) {
      const t = i / 25;
      const y = 0.55 + t * 2.3;
      const rr = 0.95 * (1 - (y - 0.35) / 2.9) + 0.06;
      lights.push({ p: [Math.cos(t * 15) * rr, y, Math.sin(t * 15) * rr], c: GARLAND_COLORS[i % GARLAND_COLORS.length] });
    }
    return { ornaments: orn, bulbs: lights };
  }, [x, z]);
  return <group position={[x, 0, z]} scale={s}>
    <mesh position={[0, 0.2, 0]} castShadow><cylinderGeometry args={[0.12, 0.16, 0.4, 10]} /><meshStandardMaterial color="#6b4423" roughness={1} /></mesh>
    {layers.map(([base, rad, h], i) => <mesh key={i} position={[0, base + h / 2, 0]} castShadow>
      <coneGeometry args={[rad, h, 18]} /><meshStandardMaterial color={['#1f6b3f', '#237a47', '#2a8a52', '#2f9a5c'][i]} roughness={0.9} />
    </mesh>)}
    {ornaments.map((o, i) => <mesh key={i} position={o.p}><sphereGeometry args={[0.075, 10, 8]} /><meshStandardMaterial color={o.c} metalness={0.5} roughness={0.25} /></mesh>)}
    {bulbs.map((o, i) => <mesh key={i} position={o.p}><sphereGeometry args={[0.04, 6, 6]} /><meshBasicMaterial color={o.c} toneMapped={false} /></mesh>)}
    <mesh position={[0, 3.22, 0]} rotation={[0, 0.6, 0]}><octahedronGeometry args={[0.2, 0]} /><meshBasicMaterial color="#ffd34d" toneMapped={false} /></mesh>
    <pointLight position={[0, 1.8, 0.9]} color="#ffd9a0" intensity={9} distance={7} decay={2} />
  </group>;
}

function Fireplace({ L }) {
  const light = useRef();
  useFrame(({ clock }) => {
    if (light.current) light.current.intensity = 11 + Math.sin(clock.elapsedTime * 9) * 2 + Math.sin(clock.elapsedTime * 23) * 1.5;
  });
  return <group position={[-L.W / 2, 0, L.loungeTop + 1.25]}>
    <Box pos={[0.3, 0.65, 0]} size={[0.6, 1.3, 1.2]} color="#a8553f" />
    <Box pos={[0.33, 1.34, 0]} size={[0.74, 0.1, 1.4]} color="#6b3a2a" />
    <Box pos={[0.62, 0.4, 0]} size={[0.04, 0.62, 0.7]} color="#1d1512" cast={false} />
    <mesh position={[0.66, 0.27, 0]}><coneGeometry args={[0.2, 0.42, 8]} /><meshBasicMaterial color="#ff8a1f" toneMapped={false} /></mesh>
    <mesh position={[0.68, 0.22, 0.14]}><coneGeometry args={[0.12, 0.26, 8]} /><meshBasicMaterial color="#ffd34d" toneMapped={false} /></mesh>
    {[-0.4, 0, 0.4].map((dz, i) => <Box key={i} pos={[0.65, 1.12, dz]} size={[0.06, 0.3, 0.13]} color={i === 1 ? '#2a7d4f' : '#c0262d'} cast={false} />)}
    <pointLight ref={light} position={[0.9, 0.5, 0]} color="#ff9a4a" intensity={11} distance={7} decay={2} />
  </group>;
}

// Dây đèn và vòng lá thông treo trên ba bức tường, đèn nhấp nháy.
function Garland({ L }) {
  const { greens, bulbs } = useMemo(() => {
    const { W, D } = L;
    const g = [], b = [];
    const run = (len, swag, make) => {
      let i = 0;
      for (let t = 0; t <= len; t += 0.4) {
        const frac = (t % swag) / swag;
        const y = 2.82 - 0.45 * Math.sin(Math.PI * frac);
        const p = make(t, y);
        g.push(p);
        if (i++ % 2 === 0) b.push([p[0] + (p[3] || 0) * 0.07, p[1] - 0.07, p[2] + (p[4] || 0) * 0.07]);
      }
    };
    run(W - 0.6, (W - 0.6) / 5, (t, y) => [-W / 2 + 0.3 + t, y, -D / 2 + 0.1, 0, 1]);
    run(D - 0.6, 4, (t, y) => [-W / 2 + 0.1, y, -D / 2 + 0.3 + t, 1, 0]);
    run(D - 0.6, 4, (t, y) => [W / 2 - 0.1, y, -D / 2 + 0.3 + t, -1, 0]);
    return { greens: g.map(p => [p[0], p[1], p[2]]), bulbs: b };
  }, [L]);
  const gRef = useRef(), bRef = useRef();
  const palette = useMemo(() => GARLAND_COLORS.map(c => new THREE.Color(c)), []);
  useLayoutEffect(() => {
    const o = new THREE.Object3D();
    greens.forEach((p, i) => { o.position.set(p[0], p[1], p[2]); o.updateMatrix(); gRef.current.setMatrixAt(i, o.matrix); });
    gRef.current.instanceMatrix.needsUpdate = true;
    bulbs.forEach((p, i) => {
      o.position.set(p[0], p[1], p[2]); o.updateMatrix();
      bRef.current.setMatrixAt(i, o.matrix); bRef.current.setColorAt(i, palette[i % palette.length]);
    });
    bRef.current.instanceMatrix.needsUpdate = true;
    if (bRef.current.instanceColor) bRef.current.instanceColor.needsUpdate = true;
  }, [greens, bulbs, palette]);
  const acc = useRef(0);
  useFrame((_, dt) => {
    acc.current += dt;
    if (acc.current < 0.25 || !bRef.current) return;
    acc.current = 0;
    const t = performance.now() / 1000;
    const c = new THREE.Color();
    bulbs.forEach((_, i) => {
      c.copy(palette[i % palette.length]).multiplyScalar(0.4 + 0.6 * (0.5 + 0.5 * Math.sin(t * 3 + i * 1.7)));
      bRef.current.setColorAt(i, c);
    });
    if (bRef.current.instanceColor) bRef.current.instanceColor.needsUpdate = true;
  });
  return <>
    <instancedMesh ref={gRef} args={[undefined, undefined, greens.length]} frustumCulled={false}>
      <sphereGeometry args={[0.075, 8, 6]} /><meshStandardMaterial color="#2f7d4a" roughness={0.9} />
    </instancedMesh>
    <instancedMesh ref={bRef} args={[undefined, undefined, bulbs.length]} frustumCulled={false}>
      <sphereGeometry args={[0.06, 8, 6]} /><meshBasicMaterial color="#ffffff" toneMapped={false} />
    </instancedMesh>
  </>;
}

function Room({ L, occupiedDesks }) {
  const { W, D } = L;
  const winW = Math.min(3.2, W * 0.24);
  return <group>
    <mesh position={[0, -0.1, 0]} receiveShadow><boxGeometry args={[W, 0.2, D]} /><meshStandardMaterial color="#eef2f4" roughness={0.95} /></mesh>
    {/* Thảm khu làm việc */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, (-D / 2 + L.loungeTop) / 2]} receiveShadow>
      <planeGeometry args={[W - 0.4, L.loungeTop + D / 2 - 0.2]} /><meshStandardMaterial color="#c7dfd1" roughness={1} />
    </mesh>
    {/* Sàn gỗ khu nghỉ + thảm đỏ dưới bàn họp */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, (L.loungeTop + D / 2) / 2]} receiveShadow>
      <planeGeometry args={[W - 0.4, D / 2 - L.loungeTop - 0.2]} /><meshStandardMaterial color="#e2d3b8" roughness={0.9} />
    </mesh>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.012, L.zl + 0.2]} receiveShadow><circleGeometry args={[1.55, 36]} /><meshStandardMaterial color="#b3262d" roughness={1} /></mesh>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.014, L.zl + 0.2]}><ringGeometry args={[1.28, 1.38, 36]} /><meshStandardMaterial color="#f4efe6" roughness={1} /></mesh>
    {/* Tường + len chân tường đỏ */}
    <Box pos={[0, 1.5, -D / 2 - 0.1]} size={[W + 0.4, 3, 0.2]} color="#fff7ee" />
    <Box pos={[-W / 2 - 0.1, 1.5, 0]} size={[0.2, 3, D]} color="#f7f0e6" />
    <Box pos={[W / 2 + 0.1, 1.5, 0]} size={[0.2, 3, D]} color="#f7f0e6" />
    <Box pos={[0, 0.08, -D / 2 + 0.02]} size={[W, 0.16, 0.06]} color="#9c2a2e" cast={false} />
    <Box pos={[-W / 2 + 0.02, 0.08, 0]} size={[0.06, 0.16, D]} color="#9c2a2e" cast={false} />
    <Box pos={[W / 2 - 0.02, 0.08, 0]} size={[0.06, 0.16, D]} color="#9c2a2e" cast={false} />
    {[-0.3, 0.3].map(f => <Window key={f} x={f * W} w={winW} z={-D / 2 + 0.01} />)}
    {/* Cửa vào + vòng nguyệt quế */}
    <Box pos={[-W / 2 + 0.03, 1.05, L.doorZ]} size={[0.06, 2.1, 1.1]} color="#8f5508" cast={false} />
    <Box pos={[-W / 2 + 0.07, 1.05, L.doorZ + 0.35]} size={[0.04, 0.12, 0.04]} color="#e9eef0" cast={false} />
    <group position={[-W / 2 + 0.12, 1.65, L.doorZ]} rotation={[0, Math.PI / 2, 0]}>
      <mesh><torusGeometry args={[0.27, 0.07, 10, 26]} /><meshStandardMaterial color="#2a7d4f" roughness={0.9} /></mesh>
      <mesh position={[0, -0.27, 0.05]}><boxGeometry args={[0.2, 0.1, 0.05]} /><meshStandardMaterial color="#c0262d" /></mesh>
    </group>
    {L.desks.map((d, i) => <Desk key={i} desk={d} occupied={occupiedDesks.has(i)} />)}
    <Lounge L={L} />
    <Fireplace L={L} />
    <Garland L={L} />
    {/* Cây thông và quà ở hai góc phòng */}
    <ChristmasTree x={W / 2 - 1.1} z={-D / 2 + 1.1} s={1} />
    <ChristmasTree x={-W / 2 + 1.1} z={-D / 2 + 1.1} s={0.8} />
    <Gift pos={[W / 2 - 0.55, -D / 2 + 2.35]} size={0.5} color="#c0262d" rot={0.3} />
    <Gift pos={[W / 2 - 1.45, -D / 2 + 2.3]} size={0.38} color="#2a7d4f" ribbon="#f4efe6" rot={-0.2} />
    <Gift pos={[W / 2 - 1.0, -D / 2 + 2.5]} size={0.3} color="#3a86ff" rot={0.6} />
    <Gift pos={[-W / 2 + 0.6, -D / 2 + 2.2]} size={0.42} color="#c0262d" rot={-0.3} />
    <Gift pos={[-W / 2 + 1.3, -D / 2 + 2.05]} size={0.34} color="#2a7d4f" ribbon="#f4efe6" rot={0.4} />
  </group>;
}

// ───────── Khu phố bao quanh, tuyết, bầu trời ─────────
const PALETTE = ['#8b6f5a', '#6e7f91', '#a08a6d', '#7a6a8a', '#5c7a6e', '#9a6a5a', '#7d8a98', '#b59b7a'];

function makeWindowTextures() {
  const size = 256, cols = 4, rows = 3;
  const mk = () => { const c = document.createElement('canvas'); c.width = size; c.height = size; return c; };
  const a = mk(), b = mk();
  const ca = a.getContext('2d'), cb = b.getContext('2d');
  ca.fillStyle = '#ffffff'; ca.fillRect(0, 0, size, size);
  cb.fillStyle = '#000000'; cb.fillRect(0, 0, size, size);
  const r = rng(11);
  const cw = size / cols, ch = size / rows;
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const x = i * cw + cw * 0.2, y = j * ch + ch * 0.22, w = cw * 0.6, h = ch * 0.5;
    const lit = r() < 0.55;
    ca.fillStyle = lit ? '#f1d9a0' : '#1b2a3d'; ca.fillRect(x, y, w, h);
    if (lit) { cb.fillStyle = r() < 0.2 ? '#ff9f5a' : '#ffd98a'; cb.fillRect(x, y, w, h); }
  }
  const wrap = canvas => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };
  return { map: wrap(a), emit: wrap(b) };
}

function makeCity(L, gap) {
  const rnd = rng(2026);
  const out = [];
  const layers = [
    { g: gap, hMin: 8, hMax: 26, sp: [0.6, 1.8] },
    { g: gap + 14, hMin: 22, hMax: 50, sp: [2, 5] }
  ];
  for (const ly of layers) {
    const hw = L.W / 2 + ly.g, hd = L.D / 2 + ly.g;
    const add = (x, z, w, d) => out.push({ x, z, w, d, h: ly.hMin + rnd() * (ly.hMax - ly.hMin), c: Math.floor(rnd() * PALETTE.length), ox: rnd(), oy: rnd() });
    for (const sz of [-1, 1]) {
      let x = -(hw + 26);
      while (x < hw + 26) {
        const w = 5 + rnd() * 5, d = 6 + rnd() * 5;
        add(x + w / 2, sz * (hd + d / 2), w, d);
        x += w + ly.sp[0] + rnd() * (ly.sp[1] - ly.sp[0]);
      }
    }
    for (const sx of [-1, 1]) {
      let z = -hd;
      while (z < hd - 3) {
        const d = Math.min(5 + rnd() * 5, hd - z), w = 6 + rnd() * 5;
        add(sx * (hw + w / 2), z + d / 2, w, d);
        z += d + ly.sp[0] + rnd() * (ly.sp[1] - ly.sp[0]);
      }
    }
  }
  return out;
}

function buildingGeometry(b) {
  const g = new THREE.BoxGeometry(b.w, b.h, b.d);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const face = Math.floor(i / 4); // px, nx, py, ny, pz, nz
    const rx = (face < 2 ? b.d : face >= 4 ? b.w : 0.5) / 8;
    const ry = (face === 2 || face === 3 ? 0.5 : b.h) / 9.6;
    uv.setXY(i, uv.getX(i) * rx + b.ox, uv.getY(i) * ry + b.oy);
  }
  g.translate(0, b.h / 2 - 0.2, 0);
  return g;
}

function Pine({ x, z, s = 1, lit }) {
  const layers = [[0.6, 1.6, 2.4], [1.9, 1.25, 2.0], [3.1, 0.85, 1.7]];
  const dots = useMemo(() => {
    const r = rng(Math.round(x * 31 + z * 17) + 3);
    return Array.from({ length: 9 }, (_, i) => {
      const ang = r() * Math.PI * 2, f = 0.15 + r() * 0.6, li = i % 3, [base, rad, h] = layers[li];
      const rr = rad * (1 - f) * 1.03;
      return { p: [Math.cos(ang) * rr, base + f * h, Math.sin(ang) * rr], c: GARLAND_COLORS[i % GARLAND_COLORS.length] };
    });
  }, [x, z]);
  return <group position={[x, 0, z]} scale={s}>
    <mesh position={[0, 0.4, 0]}><cylinderGeometry args={[0.18, 0.24, 0.8, 8]} /><meshStandardMaterial color="#5a3a22" roughness={1} /></mesh>
    {layers.map(([base, rad, h], i) => <group key={i}>
      <mesh position={[0, base + h / 2, 0]}><coneGeometry args={[rad, h, 12]} /><meshStandardMaterial color="#245a3b" roughness={0.95} /></mesh>
      <mesh position={[0, base + h * 0.72, 0]}><coneGeometry args={[rad * 0.55, h * 0.5, 12]} /><meshStandardMaterial color="#f3f7ff" roughness={1} /></mesh>
    </group>)}
    {lit && dots.map((d, i) => <mesh key={i} position={d.p}><sphereGeometry args={[0.09, 6, 6]} /><meshBasicMaterial color={d.c} toneMapped={false} /></mesh>)}
  </group>;
}

function Snowman({ x, z, rot = 0 }) {
  const white = <meshStandardMaterial color="#f6f9ff" roughness={1} />;
  return <group position={[x, 0, z]} rotation={[0, rot, 0]}>
    <mesh position={[0, 0.55, 0]}><sphereGeometry args={[0.55, 14, 12]} />{white}</mesh>
    <mesh position={[0, 1.3, 0]}><sphereGeometry args={[0.4, 14, 12]} />{white}</mesh>
    <mesh position={[0, 1.88, 0]}><sphereGeometry args={[0.28, 14, 12]} />{white}</mesh>
    <mesh position={[-0.1, 1.95, 0.24]}><sphereGeometry args={[0.035, 6, 6]} /><meshBasicMaterial color="#111" /></mesh>
    <mesh position={[0.1, 1.95, 0.24]}><sphereGeometry args={[0.035, 6, 6]} /><meshBasicMaterial color="#111" /></mesh>
    <mesh position={[0, 1.86, 0.4]} rotation={[Math.PI / 2, 0, 0]}><coneGeometry args={[0.05, 0.28, 8]} /><meshStandardMaterial color="#ff7a1a" /></mesh>
    <mesh position={[0, 2.2, 0]}><cylinderGeometry args={[0.2, 0.2, 0.28, 12]} /><meshStandardMaterial color="#1c1c24" /></mesh>
    <mesh position={[0, 2.08, 0]}><cylinderGeometry args={[0.32, 0.32, 0.04, 14]} /><meshStandardMaterial color="#1c1c24" /></mesh>
    <mesh position={[0, 1.58, 0]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.27, 0.06, 8, 18]} /><meshStandardMaterial color="#c0262d" /></mesh>
  </group>;
}

function Lamp({ x, z }) {
  return <group position={[x, 0, z]}>
    <mesh position={[0, 2.25, 0]}><cylinderGeometry args={[0.06, 0.08, 4.5, 8]} /><meshStandardMaterial color="#3b4452" /></mesh>
    <mesh position={[0, 4.6, 0]}><sphereGeometry args={[0.22, 10, 8]} /><meshBasicMaterial color="#ffe3a1" toneMapped={false} /></mesh>
    <mesh position={[0, 4.6, 0]}><sphereGeometry args={[0.55, 10, 8]} /><meshBasicMaterial color="#ffe3a1" transparent opacity={0.16} depthWrite={false} /></mesh>
  </group>;
}

function Surroundings({ L, gap }) {
  const hw0 = L.W / 2, hd0 = L.D / 2;
  const rc = gap - 6;
  const tex = useMemo(() => makeWindowTextures(), []);
  const mats = useMemo(() => PALETTE.map(color => new THREE.MeshStandardMaterial({
    color, map: tex.map, emissiveMap: tex.emit, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.9, roughness: 0.9
  })), [tex]);
  const city = useMemo(() => makeCity(L, gap).map(b => ({ ...b, geo: buildingGeometry(b) })), [L, gap]);
  const { trees, lamps } = useMemo(() => {
    const rnd = rng(77);
    const trees = [], lamps = [];
    const along = (from, to, step, fn) => { for (let t = from; t <= to; t += step + rnd() * 1.5) fn(t); };
    const ot = rc - 4.5, ol = rc + 3.4;
    const tree = (x, z) => trees.push({ x, z, s: 0.8 + rnd() * 0.5, lit: rnd() < 0.6 });
    along(-(hw0 + ot), hw0 + ot, 5.5, x => tree(x, -(hd0 + ot)));
    for (const sx of [-1, 1]) along(-(hd0 + ot) + 5, hd0 + ot, 5.5, z => tree(sx * (hw0 + ot), z));
    for (const sx of [-1, 1]) along(hw0 + 4, hw0 + ot, 5.5, x => tree(sx * x, hd0 + ot));
    along(-(hw0 + ol), hw0 + ol, 9, x => lamps.push([x, -(hd0 + ol)]));
    for (const sx of [-1, 1]) along(-(hd0 + ol), hd0 + ol, 9, z => lamps.push([sx * (hw0 + ol), z]));
    for (const sx of [-1, 1]) along(hw0 + 8, hw0 + ol, 9, x => lamps.push([sx * x, hd0 + ol]));
    return { trees, lamps };
  }, [hw0, hd0, rc]);

  const ring = (o, wd, color, y) => <>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, y, -(hd0 + o)]}><planeGeometry args={[2 * (hw0 + o) + wd, wd]} /><meshStandardMaterial color={color} roughness={1} /></mesh>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, y, hd0 + o]}><planeGeometry args={[2 * (hw0 + o) + wd, wd]} /><meshStandardMaterial color={color} roughness={1} /></mesh>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-(hw0 + o), y, 0]}><planeGeometry args={[wd, 2 * (hd0 + o) + wd]} /><meshStandardMaterial color={color} roughness={1} /></mesh>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[hw0 + o, y, 0]}><planeGeometry args={[wd, 2 * (hd0 + o) + wd]} /><meshStandardMaterial color={color} roughness={1} /></mesh>
  </>;

  return <group>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.21, 0]}><planeGeometry args={[700, 700]} /><meshStandardMaterial color="#cfdcf0" roughness={1} /></mesh>
    {ring(rc, 5, '#27303b', -0.19)}
    {ring(rc + 3.4, 1.8, '#c4cfdf', -0.185)}
    {city.map((b, i) => <group key={i} position={[b.x, 0, b.z]}>
      <mesh geometry={b.geo} material={mats[b.c]} />
      <mesh position={[0, b.h - 0.05, 0]}><boxGeometry args={[b.w + 0.3, 0.4, b.d + 0.3]} /><meshStandardMaterial color="#f4f8ff" roughness={1} /></mesh>
    </group>)}
    {trees.map((t, i) => <Pine key={i} {...t} />)}
    {lamps.map((p, i) => <Lamp key={i} x={p[0]} z={p[1]} />)}
    <Snowman x={-(hw0 + 3)} z={hd0 - 3} rot={0.6} />
    <Snowman x={hw0 + 3.5} z={-hd0 + 4} rot={-0.8} />
  </group>;
}

function Snow({ range, count = 900, height = 24 }) {
  const ref = useRef();
  const data = useMemo(() => {
    const r = rng(99);
    const pos = new Float32Array(count * 3), spd = new Float32Array(count), ph = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (r() - 0.5) * range * 2; pos[i * 3 + 1] = r() * height; pos[i * 3 + 2] = (r() - 0.5) * range * 2;
      spd[i] = 0.6 + r() * 0.9; ph[i] = r() * 6.28;
    }
    return { pos, spd, ph };
  }, [range, count, height]);
  useFrame((state, dt) => {
    const attr = ref.current.geometry.attributes.position;
    const t = state.clock.elapsedTime, d = Math.min(dt, 0.05);
    for (let i = 0; i < count; i++) {
      let y = attr.array[i * 3 + 1] - data.spd[i] * d * 1.4;
      if (y < 0) y += height;
      attr.array[i * 3 + 1] = y;
      attr.array[i * 3] += Math.sin(t * 0.6 + data.ph[i]) * 0.004;
    }
    attr.needsUpdate = true;
  });
  return <points ref={ref} frustumCulled={false}>
    <bufferGeometry><bufferAttribute attach="attributes-position" args={[data.pos, 3]} /></bufferGeometry>
    <pointsMaterial size={0.14} color="#ffffff" transparent opacity={0.9} depthWrite={false} sizeAttenuation />
  </points>;
}

function Sky() {
  const stars = useMemo(() => {
    const r = rng(5), n = 500, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2, e = 0.12 + r() * 1.3, R = 260;
      pos[i * 3] = Math.cos(a) * Math.cos(e) * R; pos[i * 3 + 1] = Math.sin(e) * R; pos[i * 3 + 2] = Math.sin(a) * Math.cos(e) * R;
    }
    return pos;
  }, []);
  return <>
    <points frustumCulled={false}>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[stars, 3]} /></bufferGeometry>
      <pointsMaterial size={1.6} color="#ffffff" sizeAttenuation={false} fog={false} />
    </points>
    <mesh position={[-90, 75, -170]}><sphereGeometry args={[7, 20, 16]} /><meshBasicMaterial color="#fff4d6" fog={false} toneMapped={false} /></mesh>
  </>;
}

// ───────── Nhân viên ─────────
function Person({ person, L, world, isMe, selected, onSelect, onGone }) {
  const root = useRef(), body = useRef(), legL = useRef(), legR = useRef(), armL = useRef(), armR = useRef();
  const desk = L.desks[person.desk];
  const look = useMemo(() => {
    const h = hash(person.id);
    return { shirt: pick(SHIRTS, h, 0), hair: pick(HAIRS, h, 3), skin: pick(SKINS, h, 5), hat: (h >> 7) % 10 < 7 ? '#c0262d' : '#2a7d4f' };
  }, [person.id]);

  const leaveReq = useRef(false);
  leaveReq.current = person.leaving;
  const gone = useRef(onGone);
  gone.current = onGone;

  const sim = useRef(null);
  if (!sim.current) {
    const seated = person.spawn === 'seated';
    sim.current = {
      pos: seated ? v3(desk.x, desk.chairZ) : v3(L.doorX, L.doorZ),
      path: seated ? [] : routeEnter(L, desk),
      mode: seated ? 'seated' : 'enter',
      timer: rand(4, 25),
      heading: seated ? Math.PI : Math.PI / 2,
      face: Math.PI,
      sit: seated ? 1 : 0,
      walk: 0,
      phase: rand(0, 6),
      spot: -1
    };
  }

  useEffect(() => () => { world.taken.delete(sim.current.spot); }, [world]);

  useFrame((_, rawDt) => {
    const s = sim.current;
    const dt = Math.min(rawDt, 0.05);
    let moving = false;

    if (s.path.length) {
      const target = s.path[0];
      const dx = target.x - s.pos.x, dz = target.z - s.pos.z;
      const dist = Math.hypot(dx, dz);
      const step = WALK_SPEED * dt;
      if (dist <= Math.max(step, 1e-4)) {
        s.pos.copy(target);
        s.path.shift();
        if (!s.path.length) arrive(s);
      } else {
        s.pos.x += (dx / dist) * step;
        s.pos.z += (dz / dist) * step;
        s.heading = lerpAngle(s.heading, Math.atan2(dx, dz), 1 - Math.exp(-12 * dt));
        moving = true;
      }
    } else {
      s.heading = lerpAngle(s.heading, s.face, 1 - Math.exp(-6 * dt));
      s.timer -= dt;
      if (s.timer <= 0) next(s);
    }

    const sitTarget = !moving && (s.mode === 'seated' || (s.mode === 'idle' && L.spots[s.spot]?.sit)) ? 1 : 0;
    s.sit += (sitTarget - s.sit) * (1 - Math.exp(-10 * dt));
    s.walk += ((moving ? 1 : 0) - s.walk) * (1 - Math.exp(-10 * dt));
    s.phase += dt * 9 * s.walk;

    const swing = Math.sin(s.phase) * s.walk;
    root.current.position.set(s.pos.x, 0, s.pos.z);
    root.current.rotation.y = s.heading;
    body.current.position.y = -0.37 * s.sit + Math.abs(Math.sin(s.phase)) * 0.04 * s.walk;
    legL.current.rotation.x = swing * 0.7 - (Math.PI / 2) * s.sit;
    legR.current.rotation.x = -swing * 0.7 - (Math.PI / 2) * s.sit;
    armL.current.rotation.x = -swing * 0.6 - 1.1 * s.sit;
    armR.current.rotation.x = swing * 0.6 - 1.1 * s.sit;
  });

  function arrive(s) {
    if (s.mode === 'enter' || s.mode === 'back') {
      s.mode = 'seated'; s.face = Math.PI; s.timer = leaveReq.current ? 0.5 : rand(20, 55);
    } else if (s.mode === 'out') {
      s.mode = 'idle'; s.face = L.spots[s.spot].face; s.timer = leaveReq.current ? 0.4 : rand(6, 14);
    } else if (s.mode === 'exit') {
      gone.current(person.id);
    }
  }

  function next(s) {
    if (s.mode === 'seated') {
      if (leaveReq.current) {
        s.mode = 'exit'; s.path = routeExitFromDesk(L, desk); return;
      }
      const free = L.spots.map((_, i) => i).filter(i => !world.taken.has(i));
      if (!free.length) { s.timer = rand(5, 10); return; }
      s.spot = free[Math.floor(Math.random() * free.length)];
      world.taken.add(s.spot);
      s.mode = 'out'; s.path = routeToSpot(L, desk, L.spots[s.spot]);
    } else if (s.mode === 'idle') {
      const spot = L.spots[s.spot];
      world.taken.delete(s.spot);
      if (leaveReq.current) {
        s.mode = 'exit'; s.path = routeExitFromSpot(L, spot);
      } else {
        s.mode = 'back'; s.path = routeBackToDesk(L, desk, spot);
      }
      s.spot = -1;
    }
  }

  return <group ref={root} onClick={e => { e.stopPropagation(); onSelect(person.id); }}
    onPointerOver={() => { document.body.style.cursor = 'pointer'; }}
    onPointerOut={() => { document.body.style.cursor = ''; }}>
    {(isMe || selected) && <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
      <ringGeometry args={[0.38, 0.5, 28]} />
      <meshBasicMaterial color={selected ? '#f59e0b' : '#67d4d8'} />
    </mesh>}
    <group ref={body}>
      <group ref={legL} position={[-0.11, 0.82, 0]}>
        <mesh position={[0, -0.4, 0]} castShadow><boxGeometry args={[0.16, 0.8, 0.18]} /><meshStandardMaterial color="#2c3e50" /></mesh>
      </group>
      <group ref={legR} position={[0.11, 0.82, 0]}>
        <mesh position={[0, -0.4, 0]} castShadow><boxGeometry args={[0.16, 0.8, 0.18]} /><meshStandardMaterial color="#2c3e50" /></mesh>
      </group>
      <mesh position={[0, 1.17, 0]} castShadow><boxGeometry args={[0.5, 0.62, 0.28]} /><meshStandardMaterial color={look.shirt} roughness={0.7} /></mesh>
      <group ref={armL} position={[-0.33, 1.4, 0]}>
        <mesh position={[0, -0.28, 0]} castShadow><boxGeometry args={[0.12, 0.56, 0.14]} /><meshStandardMaterial color={look.shirt} roughness={0.7} /></mesh>
      </group>
      <group ref={armR} position={[0.33, 1.4, 0]}>
        <mesh position={[0, -0.28, 0]} castShadow><boxGeometry args={[0.12, 0.56, 0.14]} /><meshStandardMaterial color={look.shirt} roughness={0.7} /></mesh>
      </group>
      <mesh position={[0, 1.63, 0]} castShadow><sphereGeometry args={[0.18, 16, 14]} /><meshStandardMaterial color={look.skin} roughness={0.8} /></mesh>
      <mesh position={[0, 1.7, -0.02]} castShadow><sphereGeometry args={[0.19, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55]} /><meshStandardMaterial color={look.hair} roughness={0.9} /></mesh>
      <group position={[0, 1.9, -0.03]} rotation={[-0.25, 0, 0]}>
        <mesh castShadow><coneGeometry args={[0.17, 0.34, 14]} /><meshStandardMaterial color={look.hat} roughness={0.8} /></mesh>
        <mesh position={[0, -0.16, 0]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.175, 0.045, 8, 20]} /><meshStandardMaterial color="#f6f2ea" roughness={1} /></mesh>
        <mesh position={[0, 0.2, 0]}><sphereGeometry args={[0.055, 10, 8]} /><meshStandardMaterial color="#f6f2ea" roughness={1} /></mesh>
      </group>
      <Html position={[0, 2.3, 0]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
        <div className={'office-tag' + (isMe ? ' me' : '') + (selected ? ' selected' : '')}>
          {person.name}{isMe ? ' (Bạn)' : ''}
        </div>
      </Html>
    </group>
  </group>;
}

function Scene({ L, people, myId, selectedId, onSelect, onGone, world }) {
  const occupied = useMemo(() => new Set(people.map(p => p.desk)), [people]);
  const V = useMemo(() => viewParams(L), [L]);
  const span = V.span;
  return <>
    <color attach="background" args={['#0d1b33']} />
    <fog attach="fog" args={['#0d1b33', span * 1.5, span * 6 + 60]} />
    <ambientLight intensity={0.55} color="#b9c9ee" />
    <hemisphereLight args={['#dbe7ff', '#3a4a66', 0.45]} />
    <directionalLight position={[-30, 40, -20]} intensity={0.35} color="#9db8ff" />
    <directionalLight position={[L.W * 0.4, 14, L.D * 0.3]} intensity={1.0} color="#ffe9c7" castShadow
      shadow-mapSize-width={1024} shadow-mapSize-height={1024}
      shadow-camera-left={-span} shadow-camera-right={span} shadow-camera-top={span} shadow-camera-bottom={-span}
      shadow-camera-near={1} shadow-camera-far={40} />
    <Sky />
    <Snow range={span * 1.1} />
    <Surroundings L={L} gap={V.gap} />
    <Room L={L} occupiedDesks={occupied} />
    {people.map(p => <Person key={p.id} person={p} L={L} world={world} isMe={p.id === myId}
      selected={p.id === selectedId} onSelect={onSelect} onGone={onGone} />)}
    <OrbitControls target={[0, 0.6, 0]} minDistance={5} maxDistance={V.maxDist} maxPolarAngle={Math.PI / 2.1} enablePan={false} />
  </>;
}

class CanvasBoundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <div className="office-fallback">Trình duyệt không hiển thị được đồ họa 3D (WebGL). Hãy bật tăng tốc phần cứng hoặc thử trình duyệt khác.</div>
      : this.props.children;
  }
}

// ───────── Trang Văn phòng 3D ─────────
export default function Office3D({ api, user, role, locations }) {
  const isAdmin = role === 'ADMIN';
  const [locationId, setLocationId] = useState('');
  const [staff, setStaff] = useState([]);
  const [people, setPeople] = useState([]);
  const [truncated, setTruncated] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const firstLoad = useRef(true);
  const apiRef = useRef(api);
  apiRef.current = api;

  useEffect(() => {
    if (isAdmin && !locationId && locations?.length) setLocationId(locations[0].id);
  }, [isAdmin, locationId, locations]);

  const deskOf = useMemo(() => new Map(staff.map((s, i) => [s.id, i])), [staff]);
  const L = useMemo(() => makeLayout(staff.length), [staff.length]);
  const world = useMemo(() => ({ taken: new Set() }), [L]);

  const fetchOffice = useCallback(async () => {
    if (isAdmin && !locationId && locations?.length) return;
    try {
      const result = await apiRef.current(`/office/today${locationId ? `?locationId=${locationId}` : ''}`);
      if (isAdmin && (result.locationId || '') !== locationId) return;
      const list = Array.isArray(result.staff) ? result.staff : [];
      const presentMap = new Map((result.present || []).map(p => [p.id, p.checkInAt]));
      setStaff(prev => (prev.length === list.length && prev.every((s, i) => s.id === list[i].id)) ? prev : list);
      setTruncated(Boolean(result.truncated));
      setError('');
      setPeople(prev => {
        const prevMap = new Map(prev.map(p => [p.id, p]));
        const next = [];
        list.forEach((s, i) => {
          const here = presentMap.has(s.id);
          const old = prevMap.get(s.id);
          if (old) next.push({ ...old, desk: i, name: s.fullName, position: s.position, department: s.department, checkInAt: presentMap.get(s.id) || old.checkInAt, leaving: !here });
          else if (here) next.push({ id: s.id, desk: i, name: s.fullName, position: s.position, department: s.department, checkInAt: presentMap.get(s.id), leaving: false, spawn: firstLoad.current ? 'seated' : 'enter' });
        });
        return next;
      });
      firstLoad.current = false;
      setLoaded(true);
    } catch (e) {
      setError(e.message || 'Không tải được dữ liệu văn phòng');
    }
  }, [isAdmin, locationId, locations]);

  // Đổi chi nhánh: dựng lại phòng từ đầu, nhân viên đang có mặt ngồi sẵn tại bàn.
  useEffect(() => {
    firstLoad.current = true;
    setPeople([]); setStaff([]); setLoaded(false); setSelectedId(null);
  }, [locationId]);

  useEffect(() => {
    fetchOffice();
    const timer = setInterval(fetchOffice, POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') fetchOffice(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [fetchOffice]);

  const onGone = useCallback(id => {
    setPeople(prev => prev.filter(p => p.id !== id));
    setSelectedId(cur => (cur === id ? null : cur));
  }, []);

  const presentNow = people.filter(p => !p.leaving).length;
  const selected = people.find(p => p.id === selectedId);
  const camera = useMemo(() => { const v = viewParams(L); return { position: [0, v.dist * 0.73, v.dist * 0.68], fov: 38 }; }, [L]);
  const presentIds = new Set(people.filter(p => !p.leaving).map(p => p.id));

  return <div className="office-wrap">
    <div className="office-main">
      <div className="office-bar">
        <span className="office-count"><Users size={16} /> Đang có mặt <b>{presentNow}</b> / {staff.length} nhân viên</span>
        {isAdmin && locations?.length > 0 && <select className="filter-input" value={locationId}
          onChange={e => setLocationId(e.target.value)} aria-label="Chọn chi nhánh">
          {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>}
        <button className="icon-button small" onClick={fetchOffice} title="Tải lại" aria-label="Tải lại"><RefreshCw size={15} /></button>
      </div>
      <div className="office-stage">
        <CanvasBoundary>
          <Canvas key={`${L.cols}x${L.rows}`} shadows dpr={[1, 2]} camera={camera} onPointerMissed={() => setSelectedId(null)}>
            <Scene L={L} people={people} myId={user?.id} selectedId={selectedId} onSelect={setSelectedId} onGone={onGone} world={world} />
          </Canvas>
        </CanvasBoundary>
        {loaded && presentNow === 0 && <div className="office-empty">Chưa có ai chấm công vào ca. Khi nhân viên chấm công, họ sẽ bước vào văn phòng.</div>}
        {!loaded && !error && <div className="office-empty">Đang tải văn phòng…</div>}
        {error && <div className="office-empty error">{error}</div>}
        {selected && <div className="office-card">
          <b>{selected.name}</b>
          <span>{[selected.position, selected.department].filter(Boolean).join(' · ') || 'Nhân viên'}</span>
          <small>Vào ca lúc {hhmm(selected.checkInAt) || '—'}</small>
        </div>}
        <div className="office-hint">Kéo để xoay · cuộn để phóng to · bấm vào nhân viên để xem thông tin</div>
      </div>
      {truncated && <p className="office-note">Chi nhánh có nhiều nhân viên, chỉ hiển thị 48 người đầu tiên theo tên.</p>}
    </div>
    <aside className="office-side">
      <h3>Nhân viên</h3>
      <ul>
        {staff.map(s => <li key={s.id} className={presentIds.has(s.id) ? 'in' : 'out'}>
          <button disabled={!presentIds.has(s.id)} onClick={() => setSelectedId(s.id)}>
            <i /> <span>{s.fullName}</span>
            <small>{presentIds.has(s.id) ? 'Có mặt' : 'Chưa vào ca'}</small>
          </button>
        </li>)}
        {loaded && staff.length === 0 && <li className="empty">Chưa có nhân viên nào trong chi nhánh.</li>}
      </ul>
    </aside>
  </div>;
}
