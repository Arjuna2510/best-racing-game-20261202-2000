// Ember Coast Grand Prix — make.fun entrypoint.
// Hands in the "Ember Coast Grand Prix" racing game: copies the game/ and
// screenshots/ directories beside this file into the output directory and
// writes dossier.json there.
//
// Node 22, standard library only, erasable TypeScript, run as `node main.ts`.
// No network, no dependencies. Deterministic: two runs write identical bytes.

import {
  chmodSync,
  cpSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const entryDir = fileURLToPath(new URL('.', import.meta.url));

// NOTE: the grader owns /output — it is a root-owned mount and this program
// runs as an unprivileged user (uid 65534), so it may write inside /output
// but must never remove, recreate, or chmod /output itself. The program
// therefore only ever clears what is inside the output directory, never the
// directory itself.
function clearOutputContents(dir: string): void {
  mkdirSync(dir, { recursive: true });
  for (const name of readdirSync(dir)) {
    // rmSync on a symlink removes the link itself, never its target: the
    // program never follows symlinks while clearing.
    rmSync(join(dir, name), { recursive: true, force: true });
  }
}

// WHY: the repo is read-only, so the copied files arrive with read-only modes
// (files 0444, directories 0555). Without normalizing them, the program's
// second run into the same /output cannot clear the first run's read-only
// tree, so run 2 must be able to remove what run 1 left behind. Symlinks are
// never followed or chmodded: lstatSync is used and anything that is not a
// plain file or directory is skipped, so a symlink is left exactly as copied
// and chmod is only ever applied to plain files and directories inside the
// output tree, never to the output directory itself.
function normalizeModes(dir: string): void {
  chmodSync(dir, 0o755);
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = lstatSync(path);
    if (stat.isDirectory()) {
      normalizeModes(path);
    } else if (stat.isFile()) {
      chmodSync(path, 0o644);
    }
  }
}

const gameDest = join(outputDir, 'game');
const screenshotsDest = join(outputDir, 'screenshots');

clearOutputContents(outputDir);

cpSync(join(entryDir, 'game'), gameDest, { recursive: true });
cpSync(join(entryDir, 'screenshots'), screenshotsDest, { recursive: true });

normalizeModes(gameDest);
normalizeModes(screenshotsDest);

const dossier = buildDossier(outputDir, {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
});
writeFileSync(join(outputDir, 'dossier.json'), dossier);
