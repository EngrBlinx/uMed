import bcrypt from "bcryptjs";
import { Router } from "express";
import { prisma } from "../config/database.js";
import {
  requireAuth,
  signSelectionToken,
  signToken,
  verifySelectionToken,
} from "../middleware/auth.js";

const router = Router();

const userSessionInclude = {
  hospital: { select: { id: true, name: true, slug: true, logoUrl: true } },
  department: {
    select: {
      id: true,
      name: true,
      permissions: {
        include: { permission: { select: { key: true } } },
      },
    },
  },
  specialty: { select: { id: true, name: true } },
  patient: { select: { id: true } },
  doctor: { select: { id: true } },
} as const;

type SessionUserRow = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  role: string;
  isSuperAdmin: boolean;
  specialty: { id: string; name: string } | null;
  department: {
    id: string;
    name: string;
    permissions: Array<{ permission: { key: string } }>;
  } | null;
  hospital: { id: string; name: string; slug: string; logoUrl: string | null };
  patient: { id: string } | null;
  doctor: { id: string } | null;
};

function formatSessionResponse(user: SessionUserRow) {
  const token = signToken({
    sub: user.id,
    hospitalId: user.hospital.id,
    role: user.role,
  });

  return {
    requiresHospitalSelection: false,
    token,
    user: {
      id: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      role: user.role,
      isSuperAdmin: user.isSuperAdmin,
      specialty: user.specialty,
      department: user.department
        ? { id: user.department.id, name: user.department.name }
        : null,
      permissions: user.department
        ? user.department.permissions.map((dp) => dp.permission.key)
        : [],
    },
    hospital: {
      id: user.hospital.id,
      name: user.hospital.name,
      slug: user.hospital.slug,
      logoUrl: user.hospital.logoUrl,
    },
    patientId: user.patient?.id ?? null,
    doctorId: user.doctor?.id ?? null,
  };
}

/**
 * POST /api/auth/sign-in
 * Authenticate by email and password without revealing hospitals upfront.
 */
router.post("/sign-in", async (request, response) => {
  const { email, password } = request.body as Record<string, unknown>;

  if (typeof email !== "string" || !email.trim() || typeof password !== "string" || !password) {
    response.status(400).json({ error: "Email and password are required" });
    return;
  }

  const normalizedEmail = email.trim().toLowerCase();

  try {
    const candidates = await prisma.user.findMany({
      where: { email: normalizedEmail },
      include: userSessionInclude,
      orderBy: { createdAt: "asc" },
    });

    const matches: typeof candidates = [];
    for (const candidate of candidates) {
      if (await bcrypt.compare(password, candidate.passwordHash)) {
        matches.push(candidate);
      }
    }

    if (matches.length === 0) {
      response.status(401).json({ error: "Invalid email or password" });
      return;
    }

    if (matches.length === 1) {
      response.json(formatSessionResponse(matches[0]));
      return;
    }

    const selectionToken = signSelectionToken(
      normalizedEmail,
      matches.map((m) => m.hospital.id)
    );

    response.json({
      requiresHospitalSelection: true,
      selectionToken,
      hospitals: matches.map((m) => ({
        id: m.hospital.id,
        name: m.hospital.name,
        slug: m.hospital.slug,
        logoUrl: m.hospital.logoUrl,
        role: m.role,
        isSuperAdmin: m.isSuperAdmin,
      })),
    });
  } catch (error) {
    console.error("Failed to sign in:", error);
    response.status(500).json({ error: "Unable to sign in" });
  }
});

/**
 * POST /api/auth/select-hospital
 * Complete sign-in after the user picks one of their own hospitals.
 */
router.post("/select-hospital", async (request, response) => {
  const { selectionToken, hospitalId } = request.body as Record<string, unknown>;

  if (typeof selectionToken !== "string" || typeof hospitalId !== "string") {
    response.status(400).json({ error: "selectionToken and hospitalId are required" });
    return;
  }

  const decoded = verifySelectionToken(selectionToken);
  if (!decoded || !decoded.hospitalIds.includes(hospitalId)) {
    response.status(401).json({ error: "Hospital selection expired or invalid. Please sign in again." });
    return;
  }

  try {
    const user = await prisma.user.findUnique({
      where: { hospitalId_email: { hospitalId, email: decoded.email } },
      include: userSessionInclude,
    });

    if (!user) {
      response.status(404).json({ error: "Account not found for that hospital" });
      return;
    }

    response.json(formatSessionResponse(user));
  } catch (error) {
    console.error("Failed to select hospital:", error);
    response.status(500).json({ error: "Unable to complete sign-in" });
  }
});

/**
 * GET /api/auth/me
 * Refresh the authenticated user's live department permissions, specialty, and profile.
 */
router.get("/me", requireAuth, async (request, response) => {
  const user = await prisma.user.findUnique({
    where: { id: request.auth!.sub },
    include: userSessionInclude,
  });

  if (!user) {
    response.status(404).json({ error: "User not found" });
    return;
  }

  response.json(formatSessionResponse(user));
});

export default router;
