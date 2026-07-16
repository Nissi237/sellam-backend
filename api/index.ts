// Vercel serverless entry point. Every request is rewritten here (see
// vercel.json) and handled by the Express app, which still does its own routing
// because Vercel preserves the original URL through a rewrite.
//
// Socket.io is deliberately NOT initialised: serverless functions can't hold
// long-lived WebSocket connections. emitToUser/emitToOrder are no-ops without
// it (they use `io?.to(...)`), and the data they would have pushed is already
// persisted in Postgres — the client polls the REST endpoints for it instead.
import app from "../src/app";

export default app;
