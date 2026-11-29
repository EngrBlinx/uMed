import cors from "cors";
import "dotenv/config";
import express from "express";
import appointmentRoutes from "./routes/appointmentRoutes.js";
import hospitalRoutes from "./routes/hospitalRoutes.js";

const app = express();
const port = Number(process.env.PORT ?? 4000);

app.use(cors());
app.use(express.json());

// Public hospital routes (search, register, tenant auth)
app.use("/api/hospitals", hospitalRoutes);

// Protected appointment/slot routes — require JWT
app.use("/api/appointments", appointmentRoutes);

app.get("/api/health", (_request, response) => {
  response.json({ status: "ok", service: "umed-api" });
});

app.listen(port, () => {
  console.log(`uMed API listening on http://localhost:${port}`);
});
