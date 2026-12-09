// The Held Open server serves /capture.js from the published package, so a
// release without the script build would break it. Fails if packing would.
import { execFileSync } from 'node:child_process';

const output = execFileSync('pnpm', ['pack', '--dry-run', '--json'], { encoding: 'utf8' });
const packed = JSON.parse(output).files.map((file) => file.path);

const required = ['dist/index.js', 'dist-script/capture.js'];
const missing = required.filter((path) => !packed.includes(path));
if (!packed.some((path) => /^dist-script\/assets\/script-entry-.*\.js$/.test(path))) {
  missing.push('dist-script/assets/script-entry-*.js');
}
if (missing.length > 0) {
  console.error(`package is missing: ${missing.join(', ')}`);
  process.exit(1);
}
// Live chat moved to @heldopen/chat: its vendored contract and code must not ship here.
const chatFiles = packed.filter((path) => /^proto\/|chat/i.test(path));
if (chatFiles.length > 0) {
  console.error(`package still ships chat files: ${chatFiles.join(', ')}`);
  process.exit(1);
}
console.log(`package holds ${packed.length} files, including the script build`);
