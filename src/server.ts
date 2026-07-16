import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import path from "path";
import { createServer } from "http";
import { pool } from "./config/db";
import { initIo } from "./realtime/io";
import { UPLOAD_DIR } from "./middleware/upload";
import uploadRoutes from "./routes/uploadRoutes";
import clientAuthRoutes from "./auth/client/clientAuthRoutes";
import adminAuthRoutes from "./auth/admin/adminAuthRoutes";
import momoRoutes from "./routes/momoRoutes";
import productRoutes from "./routes/productRoutes";
import orderRoutes from "./routes/orderRoutes";
import reviewRoutes from "./routes/reviewRoutes";
import rfqRoutes from "./routes/rfqRoutes";
import invoiceRoutes from "./routes/invoiceRoutes";
import contractRoutes from "./routes/contractRoutes";
import messageRoutes from "./routes/messageRoutes";
import deliveryRoutes from "./routes/deliveryRoutes";
import promotionRoutes from "./routes/promotionRoutes";
import loyaltyRoutes from "./routes/loyaltyRoutes";
import subscriptionRoutes from "./routes/subscriptionRoutes";
import notificationRoutes from "./routes/notificationRoutes";
import advanceRoutes from "./routes/advanceRoutes";
import adminRoutes from "./admin/adminRoutes";
import analyticsRoutes from "./routes/analyticsRoutes";
import sellerRoutes from "./routes/sellerRoutes";
import paymentRoutes from "./routes/paymentRoutes";

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true })); // Monetbil webhooks are form-encoded

app.use("/auth", clientAuthRoutes);
// Admin auth is a separate door; register BEFORE /admin so its login isn't
// caught by the admin route's auth guard.
app.use("/admin/auth", adminAuthRoutes);
app.use("/me", momoRoutes);
app.use("/products", productRoutes);
app.use("/orders", orderRoutes);
app.use("/reviews", reviewRoutes);
app.use("/rfqs", rfqRoutes);
app.use("/invoices", invoiceRoutes);
app.use("/contracts", contractRoutes);
app.use("/messages", messageRoutes);
app.use("/delivery", deliveryRoutes);
app.use("/promotions", promotionRoutes);
app.use("/loyalty", loyaltyRoutes);
app.use("/subscription", subscriptionRoutes);
app.use("/notifications", notificationRoutes);
app.use("/advances", advanceRoutes);
app.use("/admin", adminRoutes);
app.use("/analytics", analyticsRoutes);
app.use("/sellers", sellerRoutes);
app.use("/payments", paymentRoutes);
app.use("/media", uploadRoutes);
// Serve uploaded media read-only.
app.use("/uploads", express.static(UPLOAD_DIR));

app.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", database: "connected" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ status: "error", database: "disconnected" });
  }
});

// HTTP server wraps Express so Socket.io can share the same port.
const httpServer = createServer(app);
initIo(httpServer);

const PORT = process.env.PORT || 5000;
httpServer.listen(PORT, () => {
  console.log(`Sellam API running on http://localhost:${PORT}`);
});
