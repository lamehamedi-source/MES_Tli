// Six-axis industrial robot from the Open Industry Project (public/models/robot, MIT; see NOTICE.md there),
// rigged from its link/joint data (src/data/sixAxisRobotRig.json) and driven by a damped-least-squares
// inverse-kinematics solver: give it a tool-centre-point pose and it finds the six joint angles.
import * as THREE from 'three';
import rig from './data/sixAxisRobotRig.json';
import { loadModel, loadTexture } from './modelLoader.js';

const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();

/**
 * tool: an Object3D (the end-of-arm tool) to mount on the flange; its local +Y points away from the flange.
 * tcpLocal: the tool-centre point in the flange ("tool" link) frame.
 */
/**
 * livery: 'orange' keeps the model's own paint; 'white' repaints its orange (the saturated colour) white, keeping
 * the black motors, grey parts and markings of the texture.
 */
export function createSixAxisRobot({ tool = null, tcpLocal = new THREE.Vector3(0, 0, 0), livery = 'orange' } = {}) {
  const root = new THREE.Group();
  const links = {};
  for (const l of rig.links) {
    const g = new THREE.Group();
    g.name = l.name;
    g.position.fromArray(l.offset ?? [0, 0, 0]);
    if (l.quat) g.quaternion.fromArray(l.quat);
    g.userData.rest = g.quaternion.clone();
    links[l.name] = g;
    (l.parent ? links[l.parent] : root).add(g);
  }
  const joints = rig.joints.map((j) => ({ ...j, object: links[j.link], axis: new THREE.Vector3().fromArray(j.axis), angle: 0 }));
  const aims = rig.links.filter((l) => l.aim).map((l) => [links[l.name], links[l.aim]]);

  if (tool) links.tool.add(tool);
  const tcp = new THREE.Object3D();
  tcp.position.copy(tcpLocal);
  links.tool.add(tcp);

  // meshes: each rig link that names a GLB node shows that node's geometry in its own frame
  const ready = loadModel('robot/SixAxisRobot').then((gltf) => {
    const map = loadTexture('robot/SixAxis_BaseColor.webp');
    const orm = loadTexture('robot/SixAxis_ORM.webp', { color: false });
    const material = new THREE.MeshStandardMaterial({ map, roughnessMap: orm, metalnessMap: orm, roughness: 1, metalness: 1 });
    if (livery === 'white') {
      material.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
  // repaint: the more saturated (orange) a texel, the more it becomes off-white; greys and blacks stay
  float paintSat = max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b) - min(min(diffuseColor.r, diffuseColor.g), diffuseColor.b);
  float paintLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.87, 0.88) * (0.75 + 0.6 * paintLum), smoothstep(0.12, 0.3, paintSat));`);
      };
      material.customProgramCacheKey = () => 'robotWhite';
    }
    for (const l of rig.links) {
      if (!l.node || l.node === 'Six-Axis_Tool_Suction') continue;
      const src = gltf.scene.getObjectByName(l.node);
      if (!src) continue;
      const mesh = src.clone();
      mesh.position.set(0, 0, 0);
      mesh.quaternion.identity();
      mesh.traverse((o) => { if (o.isMesh) { o.material = material; o.castShadow = false; o.receiveShadow = true; } });
      links[l.name].add(mesh);
    }
  });

  const axisQ = new THREE.Quaternion();
  function setJoints(q) {
    joints.forEach((j, i) => {
      j.angle = THREE.MathUtils.clamp(q[i], j.min, j.max);
      axisQ.setFromAxisAngle(j.axis, j.angle);
      j.object.quaternion.copy(j.object.userData.rest).multiply(axisQ);
    });
    root.updateMatrixWorld(true);
    // hydraulic cylinder and rod aim their +Z at each other
    for (const [a, b] of aims) {
      a.lookAt(b.getWorldPosition(tmpV));
      a.updateMatrixWorld(true);
    }
  }

  // ---- inverse kinematics ----
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const tcpPose = (p, q) => { tcp.updateWorldMatrix(true, false); tcp.matrixWorld.decompose(p, q, tmpV); };
  const rotErr = (target, current, out) => {
    tmpQ.copy(target).multiply(current.clone().invert());
    if (tmpQ.w < 0) { tmpQ.x = -tmpQ.x; tmpQ.y = -tmpQ.y; tmpQ.z = -tmpQ.z; tmpQ.w = -tmpQ.w; }
    const s = Math.sqrt(1 - Math.min(1, tmpQ.w * tmpQ.w));
    const angle = 2 * Math.acos(Math.min(1, tmpQ.w));
    if (s < 1e-6) return out.set(0, 0, 0);
    return out.set(tmpQ.x / s, tmpQ.y / s, tmpQ.z / s).multiplyScalar(angle);
  };
  const W_ROT = 0.6; // weight of orientation error (per radian) against position error (per scene unit)

  // Solve a 6x6 linear system A x = b in place (Gaussian elimination with partial pivoting).
  function solve6(A, b) {
    const n = 6;
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]];
      [b[c], b[p]] = [b[p], b[c]];
      for (let r = c + 1; r < n; r++) {
        const f = A[r][c] / A[c][c];
        for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
        b[r] -= f * b[c];
      }
    }
    const x = new Array(n).fill(0);
    for (let r = n - 1; r >= 0; r--) {
      let s = b[r];
      for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
      x[r] = s / A[r][r];
    }
    return x;
  }

  const e = new THREE.Vector3();
  const er = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const q1 = new THREE.Quaternion();
  /** Move the joints toward a TCP pose (world). Returns the remaining position error. */
  function solveIK(targetPos, targetQuat, iterations = 8) {
    const q = joints.map((j) => j.angle);
    let err = Infinity;
    for (let it = 0; it < iterations; it++) {
      setJoints(q);
      tcpPose(pos, quat);
      e.subVectors(targetPos, pos);
      rotErr(targetQuat, quat, er).multiplyScalar(W_ROT);
      err = e.length();
      if (err < 1e-4 && er.length() < 1e-3) break;
      const ev = [e.x, e.y, e.z, er.x, er.y, er.z];
      // numerical Jacobian, one column per joint
      const J = [[], [], [], [], [], []];
      const h = 1e-4;
      for (let i = 0; i < 6; i++) {
        q[i] += h;
        setJoints(q);
        tcpPose(p1, q1);
        q[i] -= h;
        const dp = p1.clone().sub(pos).divideScalar(h);
        const dr = rotErr(q1, quat, new THREE.Vector3()).multiplyScalar(W_ROT / h);
        [dp.x, dp.y, dp.z, dr.x, dr.y, dr.z].forEach((v, r) => { J[r][i] = v; });
      }
      // dq = Jᵀ (J Jᵀ + λ² I)⁻¹ e
      const lambda2 = 0.0025;
      const A = J.map((ri, r) => J.map((rj, c) => ri.reduce((s, v, k) => s + v * rj[k], 0) + (r === c ? lambda2 : 0)));
      const y = solve6(A, ev.slice());
      for (let i = 0; i < 6; i++) {
        let dq = 0;
        for (let r = 0; r < 6; r++) dq += J[r][i] * y[r];
        q[i] = THREE.MathUtils.clamp(q[i] + THREE.MathUtils.clamp(dq, -0.25, 0.25), joints[i].min, joints[i].max);
      }
    }
    setJoints(q);
    tcpPose(pos, quat);
    return pos.distanceTo(targetPos);
  }

  setJoints([0, 0, 0, 0, 0, 0]);
  return { root, ready, links, joints, tcp, setJoints, solveIK, angles: () => joints.map((j) => j.angle) };
}
