// A wooden artist's mannequin built from simple shapes, for scale.
// Modeled in meters with its feet at the origin and facing +Z; the caller scales it.
import * as THREE from 'three';

const wood = new THREE.MeshStandardMaterial({ color: 0xd8b48a, roughness: 0.55, metalness: 0 });
const joint = new THREE.MeshStandardMaterial({ color: 0xb08a62, roughness: 0.6, metalness: 0 });

function ellipsoid(rx, ry, rz, material = wood) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), material);
  m.scale.set(rx, ry, rz);
  return m;
}

// A segment hanging down from its pivot (the joint), length len.
function segment(len, radius, material = wood) {
  const pivot = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(radius, Math.max(0.001, len - 2 * radius), 8, 16), material);
  body.position.y = -len / 2;
  pivot.add(body);
  pivot.add(ellipsoid(radius * 1.15, radius * 1.15, radius * 1.15, joint));
  return pivot;
}

function arm(side) {
  const shoulder = segment(0.3, 0.045);
  const elbow = segment(0.27, 0.038);
  elbow.position.y = -0.3;
  const hand = ellipsoid(0.04, 0.08, 0.025);
  hand.position.y = -0.27 - 0.075;
  elbow.add(hand);
  shoulder.add(elbow);
  shoulder.position.set(0.2 * side, 0.42, 0);
  return { shoulder, elbow };
}

function leg(side) {
  const hip = segment(0.43, 0.065);
  const knee = segment(0.42, 0.05);
  knee.position.y = -0.43;
  const foot = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, 0.24), wood);
  foot.position.set(0, -0.42 - 0.02, 0.06);
  knee.add(foot);
  hip.add(knee);
  hip.position.set(0.1 * side, -0.05, 0);
  return { hip, knee };
}

export function createMannequin() {
  const root = new THREE.Group();

  const pelvis = new THREE.Group();
  pelvis.position.y = 0.95;
  pelvis.add(ellipsoid(0.17, 0.12, 0.11));
  root.add(pelvis);

  // Upper body pivots at the waist so it can lean.
  const waist = new THREE.Group();
  waist.position.y = 0.08;
  pelvis.add(waist);
  const abdomen = ellipsoid(0.13, 0.16, 0.09);
  abdomen.position.y = 0.12;
  const chest = ellipsoid(0.2, 0.2, 0.12);
  chest.position.y = 0.32;
  waist.add(abdomen, chest);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.1, 16), wood);
  neck.position.y = 0.5;
  const headPivot = new THREE.Group();
  headPivot.position.y = 0.55;
  const head = ellipsoid(0.09, 0.12, 0.1);
  head.position.y = 0.06;
  headPivot.add(head);
  waist.add(neck, headPivot);

  const left = arm(1);
  const right = arm(-1);
  waist.add(left.shoulder, right.shoulder);

  const leftLeg = leg(1);
  const rightLeg = leg(-1);
  pelvis.add(leftLeg.hip, rightLeg.hip);

  // Relaxed stance, left arm raised to the side, gesturing at the showcase bike.
  left.shoulder.rotation.set(-0.35, 0, 1.25);
  left.elbow.rotation.set(-0.2, 0, 0);
  right.shoulder.rotation.set(0.05, 0, -0.12);
  right.elbow.rotation.x = 0.25;
  leftLeg.hip.rotation.set(-0.04, 0, 0.04);
  rightLeg.hip.rotation.set(0.06, 0, -0.06);
  rightLeg.knee.rotation.x = 0.1;

  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });

  // Gentle idle: breathing and a slow look around.
  function update(t) {
    chest.scale.set(0.2 * (1 + 0.015 * Math.sin(t * 1.6)), 0.2 * (1 + 0.025 * Math.sin(t * 1.6)), 0.12);
    headPivot.rotation.y = 0.25 * Math.sin(t * 0.35);
    headPivot.rotation.x = 0.05 * Math.sin(t * 0.5);
    waist.rotation.z = 0.015 * Math.sin(t * 0.4);
  }

  return { group: root, update };
}
