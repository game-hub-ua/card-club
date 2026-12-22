import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';

const version = process.env.GITHUB_SHA || execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (!/^[a-f0-9]{40}$/.test(version)) throw new Error('Expected a full Git commit SHA.');

const output = process.argv[2] || 'dist';
const pages = ['index.html', 'games/durak.html', 'games/war.html', 'games/magnate.html'];
const assets = ['club-core.js', 'site-update.js', 'site-update.css', 'games/durak-engine.mjs'];
const versionedNames = new Map(assets.map(path => {
  const name = path.split('/').at(-1);
  const extension = extname(name);
  return [name, name.slice(0, -extension.length) + '.' + version + extension];
}));

async function write(path, contents) {
  const destination = join(output, path);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, contents);
}

function versionReferences(source) {
  return source.replace(/(["'])(\.\.?\/(?:[\w-]+\/)*)([\w-]+\.[\w]+)\1/g,
    (reference, quote, path, name) => {
      const versioned = versionedNames.get(name);
      return versioned ? quote + path + versioned + quote : reference;
    });
}

for (const path of assets) {
  const name = path.split('/').at(-1);
  await write(path.slice(0, -name.length) + versionedNames.get(name),
    versionReferences(await readFile(path, 'utf8')));
}
for (const page of pages) {
  const html = await readFile(page, 'utf8');
  const marker = 'name="club-build" content="development"';
  if (!html.includes(marker)) throw new Error('Missing build marker in ' + page);
  await write(page, versionReferences(html.replace(marker, 'name="club-build" content="' + version + '"')));
}
await write('version.json', JSON.stringify({ version }) + '\n');
