import { execFileSync } from 'node:child_process';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';

const version = process.env.GITHUB_SHA || execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (!/^[a-f0-9]{40}$/.test(version)) throw new Error('Expected a full Git commit SHA.');

const output = process.argv[2] || 'dist';
const textExtensions = /\.(?:html?|css|m?js|svg|webmanifest)$/i;
const assetExtensions = /\.(?:json|avif|gif|ico|jpe?g|png|webp|mp3|m4a|ogg|opus|wav|mp4|webm|otf|ttf|woff2?)$/i;
const privateName = /(?:^|[./_-])(?:auth|backup|config|credentials?|debug|dump|firebase|local|node_modules|package(?:-lock)?|private|secrets?|service-?accounts?|tokens?)(?:$|[./_-])/i;

// Git supplies the inventory. Only the public root files and public trees can be published.
const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0');
const files = new Set();
for (const path of tracked) {
  const inPublicTree = /^(?:games|assets|witch-spark|sounds)\//.test(path);
  // The shared browser entry imports this specific public financial module.
  // Do not publish the entire core tree (future private modules may live there).
  const publicCoreModule = path === 'core/paid-actions.mjs';
  if (path.includes('/') && !inPublicTree && !publicCoreModule) continue;
  if (path.split('/').some(part => part.startsWith('.')) || (path !== 'witch-release-config.mjs' && privateName.test(path))) continue;
  if (!textExtensions.test(path) && !assetExtensions.test(path)) continue;
  if (!inPublicTree && /\.json$/i.test(path)) continue;
  if ((await lstat(path)).isFile()) files.add(path);
}

async function write(path, contents) {
  const destination = join(output, path);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, contents);
}

function versionReference(reference, from) {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/|#|\?)/i.test(reference)) return reference;
  const [address, fragment = ''] = reference.split(/(?=#)/, 2);
  const [path, query = ''] = address.split(/\?(.*)/s, 2);
  let decoded;
  try { decoded = decodeURIComponent(path); } catch { return reference; }
  if (!files.has(posix.normalize(posix.join(posix.dirname(from), decoded)))) return reference;
  const params = new URLSearchParams(query);
  params.set('v', version);
  return path + '?' + params + fragment;
}

function versionReferences(source, from) {
  return source
    .replace(/(["'])([^\s"'<>]+)\1/g,
      (_, quote, url) => quote + versionReference(url, from) + quote)
    .replace(/(\burl\(\s*)([^"'()\s]+)(\s*\))/gi,
      (_, start, url, end) => start + versionReference(url, from) + end)
    .replace(/(\b(?:href|src|poster)=)([^"'\s`<>]+)/gi,
      (_, attribute, url) => attribute + versionReference(url, from))
    .replace(/(\b(?:srcset|imagesrcset)=)(["'])(.*?)\2/gi,
      (attribute, name, quote, list) => {
        if (/\bdata:/i.test(list)) return attribute;
        return name + quote + list.replace(/(^|,)\s*([^,\s]+)/g,
          (_, separator, url) => separator + ' ' + versionReference(url, from)).trimStart() + quote;
      });
}

const marker = 'name="club-build" content="development"';
for (const path of files) {
  if (!textExtensions.test(path)) {
    await write(path, await readFile(path));
    continue;
  }
  const source = await readFile(path, 'utf8');
  if (path === 'index.html' && !source.includes(marker)) throw new Error('Missing catalog build marker.');
  const stamped = path === 'index.html' ? source.replace(marker, 'name="club-build" content="' + version + '"') : source;
  await write(path, versionReferences(stamped, path));
}
await write('version.json', JSON.stringify({ version }) + '\n');
