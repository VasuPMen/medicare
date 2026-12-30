import { createServer } from 'node:http';
import { Server } from 'socket.io';
import mongoose from 'mongoose';
import { config, assertConfig } from './config.js';
import { app } from './app.js';
import { setIo, userFromToken } from './lib.js';

export async function start() {
  assertConfig();
  await mongoose.connect(config.mongoUri);
  await Promise.all(Object.values(mongoose.models).map((m) => m.init())); // create indexes

  const server = createServer(app);
  const io = new Server(server);
  io.use(async (socket, next) => {
    const token = /(?:^|;\s*)token=([^;]+)/.exec(socket.handshake.headers.cookie || '')?.[1];
    const user = await userFromToken(token);
    if (!user) return next(new Error('unauthorized'));
    socket.join(String(user._id));
    next();
  });
  setIo(io);
  server.listen(config.port, () => console.log(`MediCare API on http://localhost:${config.port}`));
}

start().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
