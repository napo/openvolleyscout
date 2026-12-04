// Copies the scoresheet (referto) parser of https://github.com/napo/analisirefertogara into
// src/vendor/referto/, at a given tag, so OpenVolleyScout follows it. The copied files are never edited
// here: a fix is made in analisirefertogara, then this script is run again with the new tag.
//
//   npm run sync:referto -- --tag v0.44        (downloads the tag from GitHub)
//   npm run sync:referto -- --from ../analisirefertogara   (local checkout, for trials: recorded as "local")
//
// The list of files comes from webapp/src/parser-files.json of that same tag.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const vendor = join(root, 'src/vendor/referto');
const REPO = 'napo/analisirefertogara';

const args = process.argv.slice(2);
const option = name => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};
const tag = option('tag');
const from = option('from');
if ((!tag && !from) || (tag && from)) {
  console.error('Usage: sync-referto.mjs --tag vX.Y   or   sync-referto.mjs --from <path to analisirefertogara>');
  process.exit(1);
}
if (tag && !/^v\d+(\.\d+){1,2}$/.test(tag)) {
  console.error(`Not a release tag: ${tag}`);
  process.exit(1);
}

const read = async relative => {
  if (from) return readFileSync(join(resolve(from), relative));
  const response = await fetch(`https://raw.githubusercontent.com/${REPO}/${tag}/${relative}`);
  if (!response.ok) throw new Error(`${relative}: HTTP ${response.status} at ${tag}`);
  return Buffer.from(await response.arrayBuffer());
};
const list = async folder => {
  if (from) {
    return readdirSync(join(resolve(from), folder));
  }
  const response = await fetch(`https://api.github.com/repos/${REPO}/contents/${folder}?ref=${tag}`);
  if (!response.ok) throw new Error(`${folder}: HTTP ${response.status} at ${tag}`);
  return (await response.json()).map(entry => entry.name);
};

const manifest = JSON.parse((await read('webapp/src/parser-files.json')).toString('utf8'));
const files = new Map();
for (const file of manifest.files) files.set(join(vendor, file), await read(`webapp/src/${file}`));
const assets = new Map();
for (const folder of manifest.assets) {
  for (const name of await list(`webapp/${folder}`)) {
    assets.set(join(root, 'public', folder.replace(/^public\//, ''), name), await read(`webapp/${folder}/${name}`));
  }
}

// Everything was read: only now the previous copy is replaced.
// The type declarations (*.d.ts) are written here, not copied: they survive the replacement.
const keptTypings = existsSync(vendor)
  ? readdirSync(vendor).filter(name => name.endsWith('.d.ts')).map(name => [name, readFileSync(join(vendor, name))])
  : [];
rmSync(vendor, { recursive: true, force: true });
for (const [path, content] of [...files, ...assets]) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}
mkdirSync(vendor, { recursive: true });
for (const [name, content] of keptTypings) writeFileSync(join(vendor, name), content);
writeFileSync(join(vendor, 'SOURCE.json'), `${JSON.stringify({
  repository: `https://github.com/${REPO}`,
  tag: tag ?? 'local',
  files: manifest.files.length,
}, null, 2)}\n`);
console.log(`Copied ${files.size} files and ${assets.size} assets from ${tag ?? 'a local checkout'}.`);
