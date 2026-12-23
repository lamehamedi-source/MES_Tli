// Release: bump the version in package.json and turn CHANGELOG.md's "Unreleased" notes into the new version's entry,
// with today's date and the commits since the previous version.
//   npm run release -- patch|minor|major ["Title"]
import { readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const [bump = 'patch', title = ''] = process.argv.slice(2);
if (!['patch', 'minor', 'major'].includes(bump)) { console.error('Usage: npm run release -- patch|minor|major ["Title"]'); process.exit(1); }

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const [ma, mi, pa] = pkg.version.split('.').map(Number);
const next = bump === 'major' ? `${ma + 1}.0.0` : bump === 'minor' ? `${ma}.${mi + 1}.0` : `${ma}.${mi}.${pa + 1}`;

const log = readFileSync('CHANGELOG.md', 'utf8');
const m = log.match(/## Unreleased\n([\s\S]*?)(?=\n## )/);
const notes = m ? m[1].trim() : '';
if (!notes) { console.error('CHANGELOG.md has no notes under "## Unreleased": add them first.'); process.exit(1); }

// commits since the previous version's last listed commit
const latest = log.match(/\n## \d+\.\d+\.\d+[^\n]*\n([\s\S]*?)(?=\n## |$)/); // the newest version's entry
const listed = latest ? [...latest[1].matchAll(/`([0-9a-f]{7,})`/g)].map((x) => x[1]) : [];
let range = '';
try {
  const since = listed.length ? `${listed[listed.length - 1]}..HEAD` : 'HEAD';
  const commits = execSync(`git log --reverse --format=%h ${since}`).toString().trim().split('\n').filter(Boolean);
  if (commits.length) range = `Commits ${commits.map((c) => `\`${c}\``).join(', ')}.\n`;
} catch { /* not a git checkout */ }

const date = new Date().toISOString().slice(0, 10);
const entry = `## Unreleased\n\n## ${next} — ${date}${title ? ` · ${title}` : ''}\n${range}${notes}\n`;
writeFileSync('CHANGELOG.md', log.replace(/## Unreleased\n[\s\S]*?(?=\n## )/, entry));
pkg.version = next;
writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
console.log(`Released ${next}. Commit package.json and CHANGELOG.md.`);
