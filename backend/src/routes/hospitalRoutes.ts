import bcrypt from "bcryptjs";
import { Router } from "express";
import { prisma } from "../config/database.js";
import { signToken } from "../middleware/auth.js";

const router = Router();

/** Sanitise a string into a URL-safe slug */
function toSlug(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

// ─── Hospital registration (public) ──────────────────────────────────────────

/**
 * POST /api/hospitals
 * Register a new hospital tenant.
 * Body: { name, contactEmail, adminFirstName, adminLastName, adminPassword }
 */
router.post("/", async (request, response) => {
  const { name, contactEmail, adminFirstName, adminLastName, adminPassword } =
    request.body as Record<string, unknown>;

  if (
    [name, contactEmail, adminFirstName, adminLastName, adminPassword].some(
      (v) => typeof v !== "string" || !String(v).trim()
    )
  ) {
    response.status(400).json({
      error: "name, contactEmail, adminFirstName, adminLastName, and adminPassword are required",
    });
    return;
  }

  if (!String(contactEmail).includes("@") || String(adminPassword).length < 8) {
    response
      .status(400)
      .json({ error: "Use a valid email and a password of at least 8 characters" });
    return;
  }

  const slug = toSlug(String(name));
  if (!slug) {
    response.status(400).json({ error: "Hospital name must contain at least one letter or digit" });
    return;
  }

  try {
    const passwordHash = await bcrypt.hash(String(adminPassword), 10);

    const hospital = await prisma.hospital.create({
      data: {
        name: String(name).trim(),
        slug,
        contactEmail: String(contactEmail).trim().toLowerCase(),
        users: {
          create: {
            firstName: String(adminFirstName).trim(),
            lastName: String(adminLastName).trim(),
            email: String(contactEmail).trim().toLowerCase(),
            passwordHash,
            role: "ADMIN",
          },
        },
      },
      include: { users: true },
    });

    const admin = hospital.users[0];

    response.status(201).json({
      hospital: {
        id: hospital.id,
        name: hospital.name,
        slug: hospital.slug,
        contactEmail: hospital.contactEmail,
      },
      message: "Hospital registered. Sign in to manage your workspace.",
      adminId: admin.id,
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "P2002") {
      response.status(409).json({
        error: "A hospital with that name already exists. Try a more specific name.",
      });
      return;
    }
    response.status(500).json({ error: "Unable to register hospital" });
  }
});

// ─── Hospital search / lookup (public) ───────────────────────────────────────

/**
 * GET /api/hospitals?q=<search>
 * Search hospitals by name or slug.
 */
router.get("/", async (request, response) => {
  const q = typeof request.query.q === "string" ? request.query.q.trim() : "";

  const hospitals = await prisma.hospital.findMany({
    where: q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { slug: { contains: q, mode: "insensitive" } },
          ],
        }
      : undefined,
    select: { id: true, name: true, slug: true, logoUrl: true, contactEmail: true },
    orderBy: { name: "asc" },
    take: 20,
  });

  response.json(hospitals);
});

/**
 * GET /api/hospitals/:slug
 * Get a single hospital by its slug (used by the tenant login page).
 */
router.get("/:slug", async (request, response) => {
  const hospital = await prisma.hospital.findUnique({
    where: { slug: request.params.slug },
    select: { id: true, name: true, slug: true, logoUrl: true },
  });

  if (!hospital) {
    response.status(404).json({ error: "Hospital not found" });
    return;
  }

  response.json(hospital);
});

// ─── Tenant-scoped auth ───────────────────────────────────────────────────────

/**
 * POST /api/hospitals/:slug/auth/sign-up
 * Patient self-registration under a specific hospital.
 */
router.post("/:slug/auth/sign-up", async (request, response) => {
  const { firstName, lastName, email, password } = request.body as Record<string, unknown>;

  if (
    [firstName, lastName, email, password].some(
      (v) => typeof v !== "string" || !String(v).trim()
    )
  ) {
    response.status(400).json({ error: "First name, last name, email, and password are required" });
    return;
  }

  if (!String(email).includes("@") || String(password).length < 8) {
    response
      .status(400)
      .json({ error: "Use a valid email and a password of at least 8 characters" });
    return;
  }

  const hospital = await prisma.hospital.findUnique({
    where: { slug: request.params.slug },
  });

  if (!hospital) {
    response.status(404).json({ error: "Hospital not found" });
    return;
  }

  try {
    const passwordHash = await bcrypt.hash(String(password), 10);

    await prisma.user.create({
      data: {
        hospitalId: hospital.id,
        firstName: String(firstName).trim(),
        lastName: String(lastName).trim(),
        email: String(email).trim().toLowerCase(),
        passwordHash,
        role: "PATIENT",
        patient: { create: { hospitalId: hospital.id } },
      },
    });

    response.status(201).json({ message: "Account created. Sign in to continue." });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "P2002") {
      response
        .status(409)
        .json({ error: "An account with that email already exists at this hospital" });
      return;
    }
    response.status(500).json({ error: "Unable to create account" });
  }
});

/**
 * POST /api/hospitals/:slug/auth/sign-in
 * Sign in under a specific hospital tenant. Returns a JWT.
 */
router.post("/:slug/auth/sign-in", async (request, response) => {
  const { email, password } = request.body as Record<string, unknown>;

  if (typeof email !== "string" || typeof password !== "string") {
    response.status(400).json({ error: "Email and password are required" });
    return;
  }

  const hospital = await prisma.hospital.findUnique({
    where: { slug: request.params.slug },
  });

  if (!hospital) {
    response.status(404).json({ error: "Hospital not found" });
    return;
  }

  const user = await prisma.user.findUnique({
    where: { hospitalId_email: { hospitalId: hospital.id, email: email.trim().toLowerCase() } },
    include: { patient: true, doctor: true },
  });

  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    response.status(401).json({ error: "Invalid email or password" });
    return;
  }

  const token = signToken({
    sub: user.id,
    hospitalId: hospital.id,
    role: user.role,
    patientId: user.patient?.id,
    doctorId: user.doctor?.id,
  });

  response.json({
    token,
    user: {
      id: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      role: user.role,
    },
    hospital: { id: hospital.id, name: hospital.name, slug: hospital.slug },
    patientId: user.patient?.id ?? null,
    doctorId: user.doctor?.id ?? null,
  });
});

export default router;
