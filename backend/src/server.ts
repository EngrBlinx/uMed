import cors from "cors";
import "dotenv/config";
import express from "express";
import { syncPermissions } from "./config/permissions.js";
import appointmentRoutes from "./routes/appointmentRoutes.js";
import authRoutes from "./routes/authRoutes.js";
import hospitalRoutes from "./routes/hospitalRoutes.js";

const app = express();
const port = Number(process.env.PORT ?? 4000);

app.use(cors());
app.use(express.json());

// Unified sign-in (does not expose hospital list)
app.use("/api/auth", authRoutes);

// Hospital registration + tenant-scoped management
app.use("/api/hospitals", hospitalRoutes);

// Protected appointment/slot routes — require JWT
app.use("/api/appointments", appointmentRoutes);

app.get("/api/health", (_request, response) => {
  response.json({ status: "ok", service: "umed-api" });
});

async function start() {
  try {
    await syncPermissions();
    console.log("Static permissions synced to database.");
  } catch (error) {
    console.error("Warning: failed to sync permissions at startup:", error);
  }

  app.listen(port, () => {
    console.log(`uMed API listening on http://localhost:${port}`);
  });
}

void start();
