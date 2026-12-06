// The catalog from the server: apply each package manifest (public/factory/packages) over the app's built-in
// builders, and read back the imported packages (3D XML in public/factory/models) that the chosen lines use.
import { applyManifest, hasPackage } from '../catalog/index.js';
import { import3DXML } from '../importers/importModel.js';
import { readModel } from './repoStore.js';

/** Apply the builder manifests (once per load of the repository). → problems found */
export function applyCatalog(repo) {
  const problems = [];
  for (const m of Object.values(repo.manifests)) {
    try { applyManifest(m); } catch (e) { problems.push(`Package ${m.id}: ${e.message}`); }
  }
  return problems;
}

/**
 * Register the imported packages that the given asset lists use (each read from its model file once per session).
 * → { problems, reports: { packageId: import report } }
 */
export async function loadImported(repo, assetLists, reports = {}) {
  const problems = [];
  const wanted = new Set(assetLists.flat().map((a) => a.packageId));
  for (const id of wanted) {
    const m = repo.manifests[id];
    if (!m || m.geometry?.kind !== '3dxml' || (hasPackage(id) && reports[id])) continue;
    try {
      const bytes = await readModel(m.geometry.file);
      const name = m.geometry.originalName ?? m.geometry.file.split('/').pop();
      const { report } = await import3DXML({ name, arrayBuffer: async () => bytes },
        { kind: m.kind, units: m.geometry.units, zUp: m.geometry.zUp, id: m.id, name: m.name, category: m.category });
      reports[id] = report;
    } catch (e) {
      problems.push(`${m.name}: ${e.message}`);
    }
  }
  return { problems, reports };
}
