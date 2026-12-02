/**
 * Local stand-in for the Upstash Redis REST API. Test use only.
 * Supports the commands the paid-call limiters use: GET, SET (EX, NX), DEL,
 * INCR, INCRBY, EXPIRE (NX), TTL. Accepts single commands (POST /),
 * /pipeline and /multi-exec. State lives in this object, so stopping and
 * starting a new server over the same `data` map models a Redis that
 * survives an app restart.
 */
import { createServer } from 'node:http';

export function createFakeUpstash({ token = 'fake-token', data = new Map(), now = () => Date.now() } = {}) {
  const stats = { commands: 0, requests: 0 };
  let server = null;

  function live(key) {
    const entry = data.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && entry.expiresAt <= now()) {
      data.delete(key);
      return null;
    }
    return entry;
  }

  function run(command) {
    stats.commands += 1;
    const [name, key, ...rest] = command.map((part) => (typeof part === 'string' ? part : String(part)));
    switch (name.toUpperCase()) {
      case 'GET': {
        const entry = live(key);
        return entry ? entry.value : null;
      }
      case 'SET': {
        const options = rest.slice(1).map((part) => part.toUpperCase());
        if (options.includes('NX') && live(key)) return null;
        const exIndex = options.indexOf('EX');
        const expiresAt = exIndex >= 0 ? now() + Number(rest[1 + exIndex + 1]) * 1000 : null;
        data.set(key, { value: rest[0], expiresAt });
        return 'OK';
      }
      case 'DEL':
        return data.delete(key) ? 1 : 0;
      case 'INCR':
      case 'INCRBY': {
        const by = name.toUpperCase() === 'INCR' ? 1 : Number(rest[0]);
        const entry = live(key);
        const next = (entry ? Number(entry.value) : 0) + by;
        data.set(key, { value: String(next), expiresAt: entry ? entry.expiresAt : null });
        return next;
      }
      case 'EXPIRE': {
        const entry = live(key);
        if (!entry) return 0;
        if (rest[1]?.toUpperCase() === 'NX' && entry.expiresAt !== null) return 0;
        entry.expiresAt = now() + Number(rest[0]) * 1000;
        return 1;
      }
      case 'TTL': {
        const entry = live(key);
        if (!entry) return -2;
        return entry.expiresAt === null ? -1 : Math.ceil((entry.expiresAt - now()) / 1000);
      }
      default:
        throw new Error(`ERR unsupported command ${name}`);
    }
  }

  function handle(request, response) {
    stats.requests += 1;
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const send = (status, payload) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(payload));
      };
      if (request.headers.authorization !== `Bearer ${token}`) return send(401, { error: 'Unauthorized' });
      try {
        const parsed = JSON.parse(body);
        if (request.url === '/pipeline' || request.url === '/multi-exec') {
          return send(200, parsed.map((command) => ({ result: run(command) })));
        }
        return send(200, { result: run(parsed) });
      } catch (error) {
        return send(400, { error: error instanceof Error ? error.message : 'bad request' });
      }
    });
  }

  return {
    data,
    stats,
    token,
    async start(port = 0) {
      server = createServer(handle);
      await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
      return `http://127.0.0.1:${server.address().port}`;
    },
    async stop() {
      if (!server) return;
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
      server = null;
    },
    /** Total count stored under keys that start with `prefix`. */
    sum(prefix) {
      let total = 0;
      for (const [key, entry] of data) if (key.startsWith(prefix)) total += Number(entry.value);
      return total;
    },
  };
}
