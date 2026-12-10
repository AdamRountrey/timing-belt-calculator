import { createServer } from 'node:http';
import { open, realpath, stat } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = dirname(fileURLToPath(import.meta.url));
const contentRoot = await realpath(join(projectRoot, process.argv.includes('--dist') ? 'dist' : '.'));
const port = Number(process.env.PORT || 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer from 1 to 65535.');
}
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};
function isInsideRoot(path) {
  const rel = relative(contentRoot, path);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}
function reply(response, code, text) {
  response.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end(text);
}

const server = createServer(async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD');
    reply(response, 405, 'Method not allowed');
    return;
  }
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (pathname.includes('\0') || pathname.includes('\\') || pathname.split('/').some(part => part.startsWith('.'))) {
      reply(response, 403, 'Forbidden');
      return;
    }
    let path = resolve(contentRoot, `.${pathname}`);
    if (!isInsideRoot(path)) {
      reply(response, 403, 'Forbidden');
      return;
    }
    if ((await stat(path)).isDirectory()) path = join(path, 'index.html');
    path = await realpath(path);
    if (!isInsideRoot(path)) {
      reply(response, 403, 'Forbidden');
      return;
    }
    const file = await open(path, 'r');
    const info = await file.stat();
    if (!info.isFile()) {
      await file.close();
      reply(response, 404, 'Not found');
      return;
    }
    response.writeHead(200, {
      'Content-Type': contentTypes[extname(path)] || 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    if (request.method === 'HEAD') {
      await file.close();
      response.end();
      return;
    }
    const stream = file.createReadStream();
    stream.on('error', () => response.destroy());
    response.on('close', () => stream.destroy());
    stream.pipe(response);
  } catch (error) {
    if (response.headersSent) response.destroy();
    else if (error instanceof URIError || error.code === 'ERR_INVALID_URL') reply(response, 400, 'Bad request');
    else if (error.code === 'ENOENT' || error.code === 'ENOTDIR') reply(response, 404, 'Not found');
    else if (error.code === 'EACCES' || error.code === 'EPERM') reply(response, 403, 'Forbidden');
    else {
      console.error('Request failed:', error.message);
      reply(response, 500, 'Server error');
    }
  }
});
server.on('error', error => {
  console.error(`Preview server failed: ${error.message}`);
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => {
  console.log(`Timing Belt Calculator: http://127.0.0.1:${port}`);
  console.log(`Serving ${contentRoot}`);
});
