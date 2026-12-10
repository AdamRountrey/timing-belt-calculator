import { cp, lstat, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = dirname(fileURLToPath(import.meta.url));
const outputPath = resolve(projectRoot, 'dist');
const requiredPaths = ['index.html', 'src', 'vendor'];

// Validate all required inputs before replacing a previous build.
for (const name of requiredPaths) {
  await stat(join(projectRoot, name));
}

// Never remove a linked directory or a path outside this project's build output.
if (dirname(outputPath) !== projectRoot || outputPath !== join(projectRoot, 'dist')) {
  throw new Error('Refusing to replace an unexpected build directory.');
}
const existingOutput = await lstat(outputPath).catch(error => {
  if (error.code === 'ENOENT') return null;
  throw error;
});
if (existingOutput?.isSymbolicLink()) {
  throw new Error('Refusing to replace a linked build directory.');
}
await rm(outputPath, { recursive: true, force: true });
await mkdir(outputPath);

for (const name of requiredPaths) {
  await cp(join(projectRoot, name), join(outputPath, name), { recursive: true });
}
for (const name of ['favicon.svg']) {
  const sourcePath = join(projectRoot, name);
  try {
    await stat(sourcePath);
    await cp(sourcePath, join(outputPath, name));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
await writeFile(join(outputPath, '.nojekyll'), '');
console.log(`Static site built in ${outputPath}`);
