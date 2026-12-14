import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Connect, Plugin } from 'vite';
import { POST } from '../api/rooms.ts';

async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const reply = await POST(
    new Request('http://localhost/api/rooms', { method: 'POST', body: Buffer.concat(chunks) }),
  );
  response.statusCode = reply.status;
  reply.headers.forEach((value, name) => response.setHeader(name, value));
  response.end(await reply.text());
}

const middleware: Connect.NextHandleFunction = (request, response, next) => {
  if (request.method !== 'POST' || request.url !== '/api/rooms') return next();
  answer(request, response).catch(next);
};

/** Runs the room service inside `npm run dev` and `npm run preview`. */
export function roomsDevServer(): Plugin {
  return {
    name: 'project86-rooms',
    configureServer: (server) => void server.middlewares.use(middleware),
    configurePreviewServer: (server) => void server.middlewares.use(middleware),
  };
}
