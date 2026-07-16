import { Server } from "socket.io";
import type { Server as HttpServer } from "http";
import { verifyToken } from "../utils/jwt";

// Socket.io singleton for real-time features (chat FR-13; later, live delivery
// tracking FR-33/34). Each authenticated socket joins a personal room
// "user:<id>" so the server can push events to a specific user.

let io: Server | null = null;

export function initIo(httpServer: HttpServer): Server {
  io = new Server(httpServer, {
    cors: { origin: "*", methods: ["GET", "POST"] },
  });

  // JWT handshake auth: client passes { auth: { token } }.
  io.use((socket, next) => {
    const token =
      socket.handshake.auth?.token ||
      (socket.handshake.headers.authorization || "").replace("Bearer ", "");
    if (!token) return next(new Error("unauthorized"));
    try {
      const payload = verifyToken(token);
      socket.data.userId = payload.userId;
      socket.data.role = payload.role;
      next();
    } catch {
      next(new Error("unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    const userId = socket.data.userId as string;
    socket.join(`user:${userId}`);

    // Delivery tracking rooms (used in Milestone C): a client watching an order.
    socket.on("tracking:join", (orderId: string) => {
      if (typeof orderId === "string") socket.join(`order:${orderId}`);
    });
    socket.on("tracking:leave", (orderId: string) => {
      if (typeof orderId === "string") socket.leave(`order:${orderId}`);
    });
  });

  return io;
}

export function emitToUser(userId: string, event: string, payload: unknown): void {
  io?.to(`user:${userId}`).emit(event, payload);
}

export function emitToOrder(orderId: string, event: string, payload: unknown): void {
  io?.to(`order:${orderId}`).emit(event, payload);
}
