// Run after `pnpm build`; budgets include each feature's static dependencies.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const KB = 1024;
const gzipSize = (path) => gzipSync(readFileSync(path)).length;
const failures = [];
const checkSize = (label, bytes, budget) => {
  const line = `${label}: ${(bytes / KB).toFixed(1)} KB gz (${bytes} B; budget ${+(budget / KB).toFixed(2)} KB)`;
  console.log(line);
  if (bytes > budget) {
    failures.push(line);
  }
};

checkSize('loader capture.js', gzipSize('dist-script/capture.js'), 5 * KB);

const scriptChunks = readdirSync('dist-script/assets').filter((file) => file.endsWith('.js'));
if (scriptChunks.length < 2) {
  failures.push(`expected the script build to code-split, found ${scriptChunks.length} chunk(s)`);
}
let largestChunk = { file: '', bytes: 0 };
for (const file of scriptChunks) {
  const bytes = gzipSize(join('dist-script/assets', file));
  if (bytes > largestChunk.bytes) {
    largestChunk = { file, bytes };
  }
}
checkSize(`largest script chunk (${largestChunk.file})`, largestChunk.bytes, 100 * KB);

// The startup budget is the measured core baseline (0.5.0, chat removed; it may only go
// down) plus 1 KB. Feature controllers stay lazy; count their complete static imports so moving code to
// a shared chunk cannot hide a budget regression.
const CORE_BASELINE_BYTES = 6992;
const manifest = JSON.parse(readFileSync('dist-script/.vite/manifest.json', 'utf8'));
const ENTRY_KEY = 'src/script-entry.ts';
const CAPTURE_KEY = 'src/capture/controller.ts';
const ANNOTATION_KEY = 'src/annotation/annotation.ts';
const RECORDER_KEY = 'src/capture/recorder.ts';
const scriptEntry = manifest[ENTRY_KEY];

function collectStaticFiles(key, files = new Set()) {
  const chunk = manifest[key];
  if (!chunk) {
    failures.push(`manifest has no ${key} chunk`);
    return files;
  }
  if (files.has(chunk.file)) {
    return files;
  }
  files.add(chunk.file);
  for (const dependency of chunk.imports ?? []) {
    collectStaticFiles(dependency, files);
  }
  if (chunk.css?.length) {
    failures.push(`${key} requires an external stylesheet; shadow styles must be inlined`);
  }
  return files;
}

function checkFileSizes(label, files, budget) {
  const bytes = [...files].reduce((sum, file) => sum + gzipSize(join('dist-script', file)), 0);
  checkSize(label, bytes, budget);
}

if (!scriptEntry) {
  failures.push(`manifest has no ${ENTRY_KEY} entry`);
} else {
  const coreFiles = collectStaticFiles(ENTRY_KEY);
  checkFileSizes('core and static imports', coreFiles, CORE_BASELINE_BYTES + 1 * KB);

  for (const [key, label, budget] of [
    [CAPTURE_KEY, 'capture', 25 * KB],
    [ANNOTATION_KEY, 'annotation', 25 * KB],
  ]) {
    const feature = manifest[key];
    if (!feature) {
      failures.push(`no ${label} chunk in the manifest: each feature must stay lazy`);
      continue;
    }
    if (coreFiles.has(feature.file)) {
      failures.push(`the core imports ${label} statically; it must only import() it`);
    }
    if (!(scriptEntry.dynamicImports ?? []).includes(key)) {
      failures.push(`the core no longer import()s ${label}`);
    }
    const featureFiles = collectStaticFiles(key);
    checkFileSizes(
      `${label} and additional static imports`,
      new Set([...featureFiles].filter((file) => !coreFiles.has(file))),
      budget,
    );
  }

  const recorder = manifest[RECORDER_KEY];
  if (!recorder) {
    failures.push('no recorder chunk in the manifest: the recorder must stay lazy');
  } else {
    if (coreFiles.has(recorder.file)) {
      failures.push('the core imports the recorder statically');
    }
    if (manifest[ANNOTATION_KEY] && collectStaticFiles(ANNOTATION_KEY).has(recorder.file)) {
      failures.push('annotation imports the recorder statically');
    }
  }
  const capture = manifest[CAPTURE_KEY];
  if (capture && manifest[ANNOTATION_KEY] && collectStaticFiles(ANNOTATION_KEY).has(capture.file)) {
    failures.push('annotation imports capture statically');
  }
}

for (const directory of ['dist', 'dist-script']) {
  const stylesheets = readdirSync(directory, { recursive: true }).filter((file) =>
    file.endsWith('.css'),
  );
  if (stylesheets.length) {
    failures.push(`${directory} emits external CSS: ${stylesheets.join(', ')}`);
  }
}

// Live chat moved to @heldopen/chat: neither its code nor its Connect/protobuf runtime may return.
const CHAT_MARKERS = /@connectrpc|@bufbuild|connectrpc\.com|heldopen\.v1\.Chat|src\/chat\//;
for (const directory of ['dist', 'dist-script']) {
  const files = readdirSync(directory, { recursive: true }).filter((file) => file.endsWith('.js'));
  const chatFiles = files.filter(
    (file) => /chat/i.test(file) || CHAT_MARKERS.test(readFileSync(join(directory, file), 'utf8')),
  );
  if (chatFiles.length) {
    failures.push(`${directory} holds chat code: ${chatFiles.join(', ')}`);
  }
}

checkSize('react entry dist/react.js', gzipSize('dist/react.js'), 2 * KB);

const libraryEntry = readFileSync('dist/index.js', 'utf8');
if (/from\s*["']react["']/.test(libraryEntry)) {
  failures.push('dist/index.js imports react — the core must stay React-free');
}
const scriptSource = scriptChunks
  .map((file) => readFileSync(join('dist-script/assets', file), 'utf8'))
  .join('\n');
if (/react\.production|__SECRET_INTERNALS/.test(scriptSource)) {
  failures.push('the script build contains React');
}

if (failures.length) {
  console.error('\nSize/shape check failed:\n- ' + failures.join('\n- '));
  process.exit(1);
}
