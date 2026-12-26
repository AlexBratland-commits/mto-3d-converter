import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { Html } from "@react-three/drei";

const ASME_OD = { 15:21.3, 20:26.7, 25:33.4, 40:48.3, 50:60.3, 80:88.9, 100:114.3, 150:168.3, 200:219.1, 250:273.0, 300:323.9, 350:355.6, 400:406.4, 450:457.2, 500:508.0, 600:609.6 };
const ASME_BEND_RADIUS_LR = { 50:76, 80:114, 100:152, 150:229, 200:305, 250:381, 300:457, 350:533, 400:610, 450:686, 500:762, 600:914 };

function parseDN(s) { if (!s) return null; const m = String(s).match(/DN\s*(\d+)/i); return m ? parseInt(m[1]) : null; }
function getOD(dn) { if (!dn) return 114.3; return ASME_OD[dn] || +(dn * 1.15).toFixed(1); }
function getBendRadius(dn) { if (!dn) return 150; return ASME_BEND_RADIUS_LR[dn] || Math.round(dn * 1.52); }
function classifyType(n) { const x = (n || '').toLowerCase(); if (x.includes('bend') || x.includes('elbow')) return 'bend'; if (x.includes('flange') || /\bwn\b/.test(x)) return 'flange'; if (x.includes('valve') || x.includes('gate')) return 'valve'; if (x.includes('reducer')) return 'reducer'; if (x.includes('tee')) return 'tee'; if (x.includes('weldlet') || x.includes('olet')) return 'weldlet'; return 'pipe'; }
function getCol(n) { switch (classifyType(n)) { case 'bend': return '#ef4444'; case 'flange': return '#3b82f6'; case 'valve': return '#f59e0b'; case 'reducer': return '#a855f7'; case 'tee': return '#14b8a6'; case 'weldlet': return '#f97316'; default: return '#9ca3af'; } }

function createMaterial(color, isMetal = true) {
  return new THREE.MeshPhysicalMaterial({
    color, metalness: isMetal ? 0.95 : 0.1, roughness: isMetal ? 0.25 : 0.6,
    clearcoat: 0.4, clearcoatRoughness: 0.1, envMapIntensity: 1.5,
  });
}
function createInsulationMaterial() {
  return new THREE.MeshPhysicalMaterial({
    color: '#ff7b00', transmission: 0.7, opacity: 0.35, transparent: true,
    roughness: 0.1, metalness: 0, thickness: 2.0, side: THREE.DoubleSide,
    depthWrite: false, ior: 1.4,
  });
}

function buildBendGeometry(comp, tubeRadius, bendRadius, idx, components) {
  const s = new THREE.Vector3(comp.start_x || 0, comp.start_y || 0, comp.start_z || 0);
  const e = new THREE.Vector3(comp.end_x || 0, comp.end_y || 0, comp.end_z || 0);
  const chord = e.clone().sub(s); const chordLen = chord.length();
  if (chordLen < 0.01 || (chordLen / 2) >= bendRadius) return null;

  let inDir = new THREE.Vector3(1, 0, 0);
  if (idx > 0) {
    const prev = components[idx - 1];
    inDir.set(prev.end_x - prev.start_x, prev.end_y - prev.start_y, prev.end_z - prev.start_z).normalize();
  }
  if (inDir.lengthSq() < 0.1) inDir.copy(chord).normalize();

  let normal = inDir.clone().cross(chord);
  if (normal.lengthSq() < 0.01) {
    let aux = new THREE.Vector3(0, 1, 0);
    if (Math.abs(inDir.y) > 0.9) aux.set(1, 0, 0);
    normal = inDir.clone().cross(aux);
  }
  normal.normalize();

  const bisect = chord.clone().cross(normal).normalize();
  const distToCenter = Math.sqrt(Math.max(0, bendRadius * bendRadius - (chordLen / 2) ** 2));
  const mid = s.clone().add(e).multiplyScalar(0.5);
  const C1 = mid.clone().add(bisect.clone().multiplyScalar(distToCenter));
  const C2 = mid.clone().sub(bisect.clone().multiplyScalar(distToCenter));
  const expectedDir = normal.clone().cross(inDir).normalize();
  const v1 = C1.clone().sub(s).normalize();
  const v2 = C2.clone().sub(s).normalize();
  const center = (v1.dot(expectedDir) > v2.dot(expectedDir)) ? C1 : C2;

  const vStart = s.clone().sub(center); const vEnd = e.clone().sub(center);
  const arcAngle = vStart.angleTo(vEnd);
  const localX = vStart.clone().normalize();
  let localZ = vStart.clone().cross(vEnd);
  if (localZ.lengthSq() < 1e-6) localZ = normal.clone();
  localZ.normalize(); const localY = localZ.clone().cross(localX).normalize();
  const basis = new THREE.Matrix4().makeBasis(localX, localY, localZ);
  const geom = new THREE.TorusGeometry(bendRadius, tubeRadius, 20, 48, arcAngle);
  return { geometry: geom, position: center, basis };
}

// [FASE 5-FIKS] Bare ett infokort er låst om gangen. Her ligger funksjonen som lukker det.
let closeOpenCard = null;

function InfoCard({ component, dn, type, length, position, locked, onClose }) {
  const name = component._name || component.component || '?';
  return (
    <Html position={position} center style={{ pointerEvents: "none" }} zIndexRange={[30, 0]}>
      <div style={{ position: "relative", background: "rgba(10,16,30,0.92)", color: "#f0f4fa", padding: locked ? "10px 38px 10px 14px" : "10px 14px", borderRadius: "12px", fontSize: "12px", fontFamily: "Inter, sans-serif", whiteSpace: "nowrap", border: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 8px 32px rgba(0,0,0,0.6)", backdropFilter: "blur(12px)", lineHeight: "1.5" }}>
        {locked && (
          <button type="button" aria-label="Lukk" onClick={onClose}
            style={{ position: "absolute", top: 4, right: 4, width: 28, height: 28, pointerEvents: "auto", cursor: "pointer", background: "none", border: 0, color: "#f0f4fa", fontSize: "18px", lineHeight: 1 }}>×</button>
        )}
        <strong style={{ color: "#fff" }}>{name}</strong>
        {component.tag && <div>{component.tag}</div>}
        {component.size_dn_nps && <div style={{ color: "#94a3b8" }}>📏 {component.size_dn_nps}</div>}
        {dn && <div style={{ color: "#94a3b8" }}>⌀ UD {getOD(dn).toFixed(1)} mm</div>}
        {component.insulation_thickness_mm > 0 && <div style={{ color: "#ffb066" }}>Isolasjon {component.insulation_thickness_mm} mm</div>}
        {type === 'bend' && dn && <div style={{ color: "#94a3b8" }}>↩ Bend-radius {getBendRadius(dn)} mm (LR)</div>}
        {component._text ? <div style={{ color: "#94a3b8" }}>📐 {component._text}</div> : length >= 1 && <div style={{ color: "#94a3b8" }}>📐 {Math.round(length)} mm</div>}
        {component.pressure_bar > 0 && <div>🔴 {component.pressure_bar} bar</div>}
        {component.temperature_c > 0 && <div>🌡 {component.temperature_c}°C</div>}
        {component.line_no && <div>🔗 {component.line_no}</div>}
        {component.direction && !component._text && <div>🧭 {component.direction}</div>}
      </div>
    </Html>
  );
}

export default function PipeComponent({ component, asmeOn, showDimensions, components, index }) {
  const meshRef = useRef();
  const [hovered, setHovered] = useState(false);
  const [clicked, setClicked] = useState(false);

  // [FASE 5-FIKS] Kortet lukkes med ny klikk, klikk utenfor, ×, Esc eller når målmodus slås av.
  const close = useRef(() => setClicked(false)).current;
  const toggle = (e) => {
    e.stopPropagation();
    if (closeOpenCard && closeOpenCard !== close) closeOpenCard();
    closeOpenCard = clicked ? null : close;
    setClicked(!clicked);
  };
  useEffect(() => { if (!showDimensions) close(); }, [showDimensions, close]);
  useEffect(() => {
    if (!clicked) return undefined;
    const onKey = (e) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clicked, close]);
  const pointer = {
    onPointerOver: (e) => { e.stopPropagation(); setHovered(true); document.body.style.cursor = "pointer"; },
    onPointerOut: () => { setHovered(false); document.body.style.cursor = "auto"; },
    onClick: showDimensions ? toggle : undefined,
    onPointerMissed: close,
  };
  const showInfo = (hovered || clicked) && showDimensions;

  const type = classifyType(component.component);
  const color = getCol(component.component);
  const dn = parseDN(component.size_dn_nps);
  
  // Fiks 1: Redusert skaleringsfaktor for tynnere rør (0.35 i stedet for 0.75)
  const radius = asmeOn && dn ? (getOD(dn) / 2) * 0.35 : (dn ? (dn / 2) * 1.0 : asmeOn ? 10 : 30); // [FASE 5-FIKS] ukjent størrelse skal ikke dominere
  
  // [FASE 5-FIKS] Liten ende av reduksjonen har naborørets diameter.
  const smallDn = parseDN(String(component.size_dn_nps || '').split('x')[1]);
  const smallRadius = smallDn ? (asmeOn ? (getOD(smallDn) / 2) * 0.35 : smallDn / 2) : radius * 0.65;

  // [FASE 5-FIKS] Laget ligger utenpå delen, i samme målestokk som rørdiameteren.
  const insulationThickness = component._hideInsulation ? 0 : (component.insulation_thickness_mm || 0) * (asmeOn ? 0.35 : 1);

  const start = new THREE.Vector3(component.start_x || 0, component.start_y || 0, component.start_z || 0);
  const end = new THREE.Vector3(component.end_x || 0, component.end_y || 0, component.end_z || 0);
  const length = start.distanceTo(end);
  const midPoint = start.clone().add(end).multiplyScalar(0.5);

  let geometry, position, quaternion;

  // Fiks 2 (Fra Claude): Håndter punkt-komponenter (lengde 0) som synlige kuler, ikke usynlige advarsler
  if (length < 1.0 && !component.component?.toLowerCase().includes('tee') && !component.component?.toLowerCase().includes('flange')) {
    return (
      <group>
        <mesh position={[start.x, start.y, start.z]} castShadow {...pointer}>
          <sphereGeometry args={[Math.max(radius * 0.9, 12), 16, 16]} />
          <primitive object={createMaterial('#3b82f6', false)} attach="material" />
        </mesh>
        {showInfo && <InfoCard component={component} dn={dn} type={type} length={0} position={[start.x, start.y + 60, start.z]} locked={clicked} onClose={close} />}
      </group>
    );
  }

  if (asmeOn && type === 'bend' && length > 0.01 && dn) {
    const bendData = buildBendGeometry(component, radius, getBendRadius(dn), index, components);
    if (bendData) {
      geometry = <torusGeometry args={[getBendRadius(dn), radius, 20, 48, Math.PI / 2]} />;
      position = bendData.position;
      quaternion = new THREE.Quaternion().setFromRotationMatrix(bendData.basis);
    }
  }

  if (!geometry) {
    if (type === 'bend' && !asmeOn) {
      const capLen = Math.max(0.1, length - radius * 2);
      geometry = <capsuleGeometry args={[radius, capLen, 16, 32]} />;
      position = midPoint;
      quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(start).normalize());
    } else if (asmeOn && type === 'flange') {
      // [FASE 5-FIKS] Hals og skive fyller hele lengden. Skivetykkelsen er et symbol, ikke et mål.
      const h = Math.min(length, Math.max(radius * 0.6, 10)), R = radius * 1.7, half = length / 2;
      const profile = component._face === 'end' ? [[0, -half], [radius, -half], [radius * 1.2, half - h], [R, half - h], [R, half], [0, half]]
        : component._face === 'start' ? [[0, -half], [R, -half], [R, -half + h], [radius * 1.2, -half + h], [radius, half], [0, half]]
          : [[0, -half], [R, -half], [R, half], [0, half]];
      geometry = <latheGeometry args={[profile.map(([x, y]) => new THREE.Vector2(x, y)), 32]} />;
      position = midPoint;
      quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(start).normalize());
    } else if (component._round) {
      // [FASE 5-FIKS] Vinkelventil: bitene går litt inn i hverandre, så hjørnet blir en glatt bue.
      const r = asmeOn ? radius * 1.1 : radius;
      geometry = <capsuleGeometry args={[r, length, 16, 32]} />;
      position = midPoint;
      quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(start).normalize());
    } else if (asmeOn && type === 'valve') {
      const size = radius * 2.2;
      geometry = <boxGeometry args={[size, size, Math.max(length, size)]} />;
      position = midPoint;
      quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), end.clone().sub(start).normalize());
    } else if (asmeOn && type === 'reducer') {
      geometry = <cylinderGeometry args={component._smallAtStart ? [radius, smallRadius, length, 32] : [smallRadius, radius, length, 32]} />;
      position = midPoint;
      quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(start).normalize());
    } else if (asmeOn && type === 'weldlet') {
      // [FASE 5-FIKS] Fra hovedrøret og helt ut til grenen.
      geometry = <cylinderGeometry args={[radius, radius * 1.5, length, 32]} />;
      position = midPoint;
      quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(start).normalize());
    } else if (component.component !== 'Bue') {
      // [FASE 5-FIKS] Plane ender, så rette deler møtes uten innsnevring. Buebiter beholder runde ender.
      geometry = <cylinderGeometry args={[radius, radius, length, 32]} />;
      position = midPoint;
      quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(start).normalize());
    } else {
      // Buebitene går litt inn i hverandre, så bendet blir glatt.
      const capLen = length;
      geometry = <capsuleGeometry args={[radius, capLen, 16, 32]} />;
      position = midPoint;
      quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(start).normalize());
    }
  }

  const material = createMaterial(color, type !== 'valve');
  const insulationMat = createInsulationMaterial();
  // [FASE 5-FIKS] Delens ytterste radius i hver ende [slutt, start], så laget aldri havner inni delen.
  const wide = asmeOn && (type === 'flange' || component.component === 'Pakning') ? 1.7 : asmeOn && type === 'valve' ? (component._round ? 1.1 : 1.56) : 1;
  const outer = asmeOn && type === 'reducer' ? (component._smallAtStart ? [radius, smallRadius] : [smallRadius, radius])
    : asmeOn && type === 'weldlet' ? [radius, radius * 1.5] : [radius * wide, radius * wide];
  const closed = wide > 1.2;
  return (
    <group>
      <mesh
        ref={meshRef}
        position={position}
        quaternion={quaternion}
        {...pointer}
        castShadow
        receiveShadow
      >
        {geometry}
        <primitive object={material} attach="material" />
      </mesh>

      {insulationThickness > 0 && (
        <mesh position={midPoint} quaternion={new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(start).normalize())}>
          <cylinderGeometry args={[outer[0] + insulationThickness, outer[1] + insulationThickness, length, 32, 1, !closed]} />
          <primitive object={insulationMat} attach="material" />
        </mesh>
      )}

      {showInfo && <InfoCard component={component} dn={dn} type={type} length={length} position={[midPoint.x, midPoint.y + radius + 100, midPoint.z]} locked={clicked} onClose={close} />}
    </group>
  );
}