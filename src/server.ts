import { createServer } from "http";
import app from "./app";
import { initIo } from "./realtime/io";

// Local dev / self-hosted entry point. Wraps the Express app in an HTTP server
// so Socket.io can share the same port, giving true real-time chat and delivery
// tracking. On Vercel this file is NOT used — api/index.ts exports the app as a
// serverless handler instead, and the client falls back to polling (serverless
// runtimes can't hold WebSocket connections open).

const httpServer = createServer(app);
initIo(httpServer);

const PORT = process.env.PORT || 5000;
httpServer.listen(PORT, () => {
  console.log(`Sellam API running on http://localhost:${PORT}`);
});
