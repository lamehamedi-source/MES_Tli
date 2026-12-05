// Shared materials and helpers for the factory asset packages. Assets are built with the floor at y = 0; the layout
// places them on the factory floor.
import * as THREE from 'three';

export const deg = THREE.MathUtils.degToRad;
export const UNITS_PER_METER = 1.8 / 1.98;
/** Height of the engine axis above the floor on the line (AGV saddles, fixtures and kit carriers hold it there). */
export const AXIS_HEIGHT = 1.3;

export const mat = {
  bay: new THREE.MeshStandardMaterial({ color: 0x323843, roughness: 0.85 }),
  stripe: new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.6 }),
  agv: new THREE.MeshStandardMaterial({ color: 0xe07b1a, roughness: 0.5, metalness: 0.3 }),
  cradle: new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.45, metalness: 0.4 }),
  steel: new THREE.MeshStandardMaterial({ color: 0x8c949e, roughness: 0.4, metalness: 0.8 }),
  benchTop: new THREE.MeshStandardMaterial({ color: 0x5a6470, roughness: 0.6, metalness: 0.4 }),
  toolCart: new THREE.MeshStandardMaterial({ color: 0xc0392b, roughness: 0.45, metalness: 0.3 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x1d2128, roughness: 0.5, metalness: 0.4 }),
  crane: new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.5, metalness: 0.4 }),
  lidar: new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.3, metalness: 0.6 }),
  hitbox: new THREE.MeshBasicMaterial({ visible: false }),
};

export function box(w, h, d, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  return m;
}

export function textTexture(lines, { width = 1024, height = 256, bg = '#14181e', fg = '#ffffff', accent = '#f2c230' } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, 18, height);
  ctx.textBaseline = 'middle';
  const [big, ...small] = lines;
  const maxWidth = width - 72;
  // Shrink the font until the text fits the width.
  const fit = (text, size, weight = '') => {
    do ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    while (ctx.measureText(text).width > maxWidth && --size > 8);
  };
  ctx.fillStyle = accent;
  fit(big, Math.round(height * 0.3), 'bold');
  ctx.fillText(big, 48, height * (small.length ? 0.3 : 0.5));
  ctx.fillStyle = fg;
  const lineH = small.length > 1 ? 0.2 : 0.22;
  small.forEach((t, i) => {
    fit(t, Math.round(height * (small.length > 1 ? 0.15 : 0.2)));
    ctx.fillText(t, 48, height * (0.62 + i * lineH));
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Arc saddle that holds a round part (engine fan case, nacelle half) whose axis runs along X at y = 0. */
export function saddle(x = 0, radius = 1.12) {
  const arc = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.06, 8, 24, deg(110)), mat.cradle);
  // Torus arcs start at angle 0 in the XY plane: spin to centre the arc on the bottom, then face along the axis.
  arc.rotation.set(0, Math.PI / 2, -deg(145));
  arc.position.set(x, 0, 0);
  return arc;
}
