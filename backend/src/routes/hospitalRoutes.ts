import bcrypt from "bcryptjs";
import { Router } from "express";
import { prisma } from "../config/database.js";
import { syncPermissions } from "../config/permissions.js";
import {
  hasPermission,
  requireAnyPermission,
  requireAuth,
  requirePermission,
  signToken,
} from "../middleware/auth.js";

const router = Router();

function toSlug(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function getParamId(param: string | string[] | undefined): string {
  return Array.isArray(param) ? param[0] : (param ?? "");
}

const patientDetailInclude = {
  user: { select: { id: true, firstName: true, lastName: true, email: true } },
  specialty: { select: { id: true, name: true } },
  specialtyTransfers: {
    orderBy: { createdAt: "desc" as const },
    take: 10,
    include: {
      fromSpecialty: { select: { id: true, name: true } },
      toSpecialty: { select: { id: true, name: true } },
      transferredBy: { select: { id: true, firstName: true, lastName: true } },
    },
  },
} as const;

// ─── Hospital registration (public) ──────────────────────────────────────────

/**
 * POST /api/hospitals
 * Register a new hospital tenant and its Super Admin account (isSuperAdmin: true, departmentId: null).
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
            isSuperAdmin: true,
            departmentId: null,
          },
        },
      },
      include: { users: true },
    });

    const superAdmin = hospital.users[0];
    const token = signToken({
      sub: superAdmin.id,
      hospitalId: hospital.id,
      role: superAdmin.role,
    });

    response.status(201).json({
      token,
      user: {
        id: superAdmin.id,
        firstName: superAdmin.firstName,
        lastName: superAdmin.lastName,
        email: superAdmin.email,
        role: superAdmin.role,
        isSuperAdmin: true,
        specialty: null,
        department: null,
        permissions: [],
      },
      hospital: {
        id: hospital.id,
        name: hospital.name,
        slug: hospital.slug,
        logoUrl: hospital.logoUrl,
      },
      patientId: null,
      doctorId: null,
      message: "Hospital registered.",
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "P2002") {
      response.status(409).json({
        error: "A hospital with that name already exists. Try a more specific name.",
      });
      return;
    }
    console.error("Failed to register hospital:", error);
    response.status(500).json({ error: "Unable to register hospital" });
  }
});

// ─── Static Permissions Catalog ───────────────────────────────────────────────

router.get(
  "/me/permissions",
  requireAuth,
  requireAnyPermission("department:manage", "user:manage"),
  async (_request, response) => {
    await syncPermissions();
    const permissions = await prisma.permission.findMany({
      orderBy: [{ category: "asc" }, { key: "asc" }],
    });
    response.json(permissions);
  }
);

// ─── Dynamic Departments CRUD (Permissions attach directly to Departments) ────

function formatDepartment(dept: {
  id: string;
  name: string;
  description: string | null;
  createdAt: Date;
  _count: { users: number };
  permissions: Array<{
    permission: { id: string; key: string; label: string; category: string };
  }>;
}) {
  return {
    id: dept.id,
    name: dept.name,
    description: dept.description,
    createdAt: dept.createdAt,
    _count: dept._count,
    permissions: dept.permissions.map((dp) => dp.permission),
  };
}

router.get(
  "/me/departments",
  requireAuth,
  requireAnyPermission("department:manage", "user:manage"),
  async (request, response) => {
    const departments = await prisma.department.findMany({
      where: { hospitalId: request.auth!.hospitalId },
      include: {
        _count: { select: { users: true } },
        permissions: {
          include: {
            permission: { select: { id: true, key: true, label: true, category: true } },
          },
        },
      },
      orderBy: { name: "asc" },
    });

    response.json(departments.map(formatDepartment));
  }
);

router.post(
  "/me/departments",
  requireAuth,
  requirePermission("department:manage"),
  async (request, response) => {
    const { hospitalId } = request.auth!;
    const { name, description, permissionKeys } = request.body as Record<string, unknown>;

    if (typeof name !== "string" || !name.trim()) {
      response.status(400).json({ error: "Department name is required" });
      return;
    }

    const keys = Array.isArray(permissionKeys)
      ? permissionKeys.filter((k): k is string => typeof k === "string")
      : [];

    await syncPermissions();
    const permissionRows = keys.length
      ? await prisma.permission.findMany({ where: { key: { in: keys } } })
      : [];

    if (permissionRows.length !== new Set(keys).size) {
      response.status(400).json({ error: "One or more selected permission keys are invalid" });
      return;
    }

    try {
      const department = await prisma.department.create({
        data: {
          hospitalId,
          name: name.trim(),
          description: typeof description === "string" && description.trim() ? description.trim() : null,
          permissions: {
            create: permissionRows.map((perm) => ({ permissionId: perm.id })),
          },
        },
        include: {
          _count: { select: { users: true } },
          permissions: {
            include: {
              permission: { select: { id: true, key: true, label: true, category: true } },
            },
          },
        },
      });

      response.status(201).json(formatDepartment(department));
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "P2002") {
        response.status(409).json({ error: "A department with that name already exists" });
        return;
      }
      console.error("Failed to create department:", error);
      response.status(500).json({ error: "Unable to create department" });
    }
  }
);

router.patch(
  "/me/departments/:id",
  requireAuth,
  requirePermission("department:manage"),
  async (request, response) => {
    const { hospitalId } = request.auth!;
    const departmentId = getParamId(request.params.id);
    const { name, description, permissionKeys } = request.body as Record<string, unknown>;

    const existing = await prisma.department.findUnique({ where: { id: departmentId } });
    if (!existing || existing.hospitalId !== hospitalId) {
      response.status(404).json({ error: "Department not found" });
      return;
    }

    if (name !== undefined && (typeof name !== "string" || !name.trim())) {
      response.status(400).json({ error: "Department name cannot be empty" });
      return;
    }

    let permissionRows: Array<{ id: string }> | null = null;
    if (permissionKeys !== undefined) {
      if (!Array.isArray(permissionKeys)) {
        response.status(400).json({ error: "permissionKeys must be an array of permission keys" });
        return;
      }
      const keys = permissionKeys.filter((k): k is string => typeof k === "string");
      await syncPermissions();
      permissionRows = keys.length
        ? await prisma.permission.findMany({ where: { key: { in: keys } } })
        : [];
      if (permissionRows.length !== new Set(keys).size) {
        response.status(400).json({ error: "One or more selected permission keys are invalid" });
        return;
      }
    }

    try {
      const updated = await prisma.$transaction(async (tx) => {
        if (permissionRows !== null) {
          await tx.departmentPermission.deleteMany({ where: { departmentId } });
          if (permissionRows.length > 0) {
            await tx.departmentPermission.createMany({
              data: permissionRows.map((p) => ({ departmentId, permissionId: p.id })),
            });
          }
        }

        return tx.department.update({
          where: { id: departmentId },
          data: {
            name: typeof name === "string" ? name.trim() : undefined,
            description:
              description === undefined
                ? undefined
                : typeof description === "string" && description.trim()
                  ? description.trim()
                  : null,
          },
          include: {
            _count: { select: { users: true } },
            permissions: {
              include: {
                permission: { select: { id: true, key: true, label: true, category: true } },
              },
            },
          },
        });
      });

      response.json(formatDepartment(updated));
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "P2002") {
        response.status(409).json({ error: "A department with that name already exists" });
        return;
      }
      console.error("Failed to update department:", error);
      response.status(500).json({ error: "Unable to update department" });
    }
  }
);

router.delete(
  "/me/departments/:id",
  requireAuth,
  requirePermission("department:manage"),
  async (request, response) => {
    const { hospitalId } = request.auth!;
    const departmentId = getParamId(request.params.id);

    const existing = await prisma.department.findUnique({
      where: { id: departmentId },
      include: { _count: { select: { users: true } } },
    });

    if (!existing || existing.hospitalId !== hospitalId) {
      response.status(404).json({ error: "Department not found" });
      return;
    }

    if (existing._count.users > 0) {
      response.status(409).json({
        error: "Reassign all staff out of this department before deleting it",
      });
      return;
    }

    await prisma.department.delete({ where: { id: departmentId } });
    response.status(204).send();
  }
);

// ─── Dynamic Specialties CRUD ─────────────────────────────────────────────────

router.get("/me/specialties", requireAuth, async (request, response) => {
  const specialties = await prisma.specialty.findMany({
    where: { hospitalId: request.auth!.hospitalId },
    include: {
      _count: { select: { users: true, patients: true } },
    },
    orderBy: { name: "asc" },
  });

  response.json(specialties);
});

router.post(
  "/me/specialties",
  requireAuth,
  requirePermission("specialty:manage"),
  async (request, response) => {
    const { hospitalId } = request.auth!;
    const { name, description } = request.body as Record<string, unknown>;

    if (typeof name !== "string" || !name.trim()) {
      response.status(400).json({ error: "Specialty name is required" });
      return;
    }

    try {
      const specialty = await prisma.specialty.create({
        data: {
          hospitalId,
          name: name.trim(),
          description: typeof description === "string" && description.trim() ? description.trim() : null,
        },
        include: { _count: { select: { users: true, patients: true } } },
      });

      response.status(201).json(specialty);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "P2002") {
        response.status(409).json({ error: "A specialty with that name already exists" });
        return;
      }
      console.error("Failed to create specialty:", error);
      response.status(500).json({ error: "Unable to create specialty" });
    }
  }
);

router.patch(
  "/me/specialties/:id",
  requireAuth,
  requirePermission("specialty:manage"),
  async (request, response) => {
    const { hospitalId } = request.auth!;
    const specialtyId = getParamId(request.params.id);
    const { name, description } = request.body as Record<string, unknown>;

    const existing = await prisma.specialty.findUnique({ where: { id: specialtyId } });
    if (!existing || existing.hospitalId !== hospitalId) {
      response.status(404).json({ error: "Specialty not found" });
      return;
    }

    if (name !== undefined && (typeof name !== "string" || !name.trim())) {
      response.status(400).json({ error: "Specialty name cannot be empty" });
      return;
    }

    try {
      const updated = await prisma.specialty.update({
        where: { id: specialtyId },
        data: {
          name: typeof name === "string" ? name.trim() : undefined,
          description:
            description === undefined
              ? undefined
              : typeof description === "string" && description.trim()
                ? description.trim()
                : null,
        },
        include: { _count: { select: { users: true, patients: true } } },
      });

      response.json(updated);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "P2002") {
        response.status(409).json({ error: "A specialty with that name already exists" });
        return;
      }
      console.error("Failed to update specialty:", error);
      response.status(500).json({ error: "Unable to update specialty" });
    }
  }
);

router.delete(
  "/me/specialties/:id",
  requireAuth,
  requirePermission("specialty:manage"),
  async (request, response) => {
    const { hospitalId } = request.auth!;
    const specialtyId = getParamId(request.params.id);

    const existing = await prisma.specialty.findUnique({ where: { id: specialtyId } });
    if (!existing || existing.hospitalId !== hospitalId) {
      response.status(404).json({ error: "Specialty not found" });
      return;
    }

    await prisma.specialty.delete({ where: { id: specialtyId } });
    response.status(204).send();
  }
);

// ─── Hospital Staff Management (Requires Department, Optional Specialty) ──────

const staffSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  role: true,
  isSuperAdmin: true,
  departmentId: true,
  specialtyId: true,
  department: { select: { id: true, name: true } },
  specialty: { select: { id: true, name: true } },
  doctor: { select: { id: true } },
  createdAt: true,
} as const;

router.get(
  "/me/staff",
  requireAuth,
  requirePermission("user:manage"),
  async (request, response) => {
    const staff = await prisma.user.findMany({
      where: {
        hospitalId: request.auth!.hospitalId,
        role: { not: "PATIENT" },
      },
      select: staffSelect,
      orderBy: [{ isSuperAdmin: "desc" }, { createdAt: "desc" }],
    });

    response.json(staff);
  }
);

router.post(
  "/me/staff",
  requireAuth,
  requirePermission("user:manage"),
  async (request, response) => {
    const { hospitalId } = request.auth!;
    const { firstName, lastName, email, password, departmentId, specialtyId, role } =
      request.body as Record<string, unknown>;

    if (
      [firstName, lastName, email, password, departmentId].some(
        (v) => typeof v !== "string" || !String(v).trim()
      )
    ) {
      response.status(400).json({
        error: "First name, last name, email, password, and department are required",
      });
      return;
    }

    if (!String(email).includes("@") || String(password).length < 8) {
      response
        .status(400)
        .json({ error: "Use a valid email and a password of at least 8 characters" });
      return;
    }

    const staffRole =
      role === "DOCTOR" ? "DOCTOR" : role === "STAFF" || role === undefined ? "STAFF" : null;
    if (!staffRole) {
      response.status(400).json({ error: "Staff role must be DOCTOR or STAFF" });
      return;
    }

    const department = await prisma.department.findUnique({
      where: { id: String(departmentId) },
    });
    if (!department || department.hospitalId !== hospitalId) {
      response.status(404).json({ error: "Selected department was not found in this hospital" });
      return;
    }

    let validSpecialtyId: string | null = null;
    if (typeof specialtyId === "string" && specialtyId.trim()) {
      const specialty = await prisma.specialty.findUnique({ where: { id: specialtyId.trim() } });
      if (!specialty || specialty.hospitalId !== hospitalId) {
        response.status(404).json({ error: "Selected specialty was not found in this hospital" });
        return;
      }
      validSpecialtyId = specialty.id;
    }

    try {
      const passwordHash = await bcrypt.hash(String(password), 10);

      const created = await prisma.user.create({
        data: {
          hospitalId,
          isSuperAdmin: false,
          departmentId: department.id,
          specialtyId: validSpecialtyId,
          firstName: String(firstName).trim(),
          lastName: String(lastName).trim(),
          email: String(email).trim().toLowerCase(),
          passwordHash,
          role: staffRole,
          ...(staffRole === "DOCTOR"
            ? {
                doctor: {
                  create: {
                    hospitalId,
                    specialtyId: validSpecialtyId,
                  },
                },
              }
            : {}),
        },
        select: staffSelect,
      });

      response.status(201).json(created);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "P2002") {
        response.status(409).json({ error: "A user with that email already exists in this hospital" });
        return;
      }
      console.error("Failed to create staff user:", error);
      response.status(500).json({ error: "Unable to create staff user" });
    }
  }
);

router.patch(
  "/me/staff/:id",
  requireAuth,
  requirePermission("user:manage"),
  async (request, response) => {
    const { hospitalId } = request.auth!;
    const targetUserId = getParamId(request.params.id);
    const { firstName, lastName, departmentId, specialtyId, role } =
      request.body as Record<string, unknown>;

    const target = await prisma.user.findUnique({
      where: { id: targetUserId },
      include: { doctor: true },
    });

    if (!target || target.hospitalId !== hospitalId || target.role === "PATIENT") {
      response.status(404).json({ error: "Staff user not found" });
      return;
    }

    if (firstName !== undefined && (typeof firstName !== "string" || !firstName.trim())) {
      response.status(400).json({ error: "First name cannot be empty" });
      return;
    }

    if (lastName !== undefined && (typeof lastName !== "string" || !lastName.trim())) {
      response.status(400).json({ error: "Last name cannot be empty" });
      return;
    }

    // Non-super-admin staff MUST belong to one Department
    let nextDepartmentId: string | null | undefined = undefined;
    if (departmentId !== undefined) {
      if (typeof departmentId !== "string" || !departmentId.trim()) {
        if (!target.isSuperAdmin) {
          response.status(400).json({ error: "Department is required for hospital staff accounts" });
          return;
        }
        nextDepartmentId = null;
      } else {
        const department = await prisma.department.findUnique({ where: { id: departmentId.trim() } });
        if (!department || department.hospitalId !== hospitalId) {
          response.status(404).json({ error: "Selected department was not found in this hospital" });
          return;
        }
        nextDepartmentId = department.id;
      }
    } else if (!target.isSuperAdmin && !target.departmentId) {
      response.status(400).json({ error: "Department is required for hospital staff accounts" });
      return;
    }

    let nextSpecialtyId: string | null | undefined = undefined;
    if (specialtyId !== undefined) {
      if (specialtyId === null || (typeof specialtyId === "string" && !specialtyId.trim())) {
        nextSpecialtyId = null;
      } else if (typeof specialtyId === "string") {
        const specialty = await prisma.specialty.findUnique({ where: { id: specialtyId.trim() } });
        if (!specialty || specialty.hospitalId !== hospitalId) {
          response.status(404).json({ error: "Selected specialty was not found in this hospital" });
          return;
        }
        nextSpecialtyId = specialty.id;
      } else {
        response.status(400).json({ error: "Invalid specialtyId" });
        return;
      }
    }

    let nextRole = target.role;
    if (role !== undefined && !target.isSuperAdmin) {
      if (role !== "DOCTOR" && role !== "STAFF") {
        response.status(400).json({ error: "Staff role must be DOCTOR or STAFF" });
        return;
      }
      nextRole = role;
    }

    try {
      const updated = await prisma.$transaction(async (tx) => {
        const resolvedSpecialtyId =
          nextSpecialtyId !== undefined ? nextSpecialtyId : target.specialtyId;

        if (nextRole === "DOCTOR") {
          if (target.doctor) {
            await tx.doctor.update({
              where: { id: target.doctor.id },
              data: { specialtyId: resolvedSpecialtyId },
            });
          } else {
            await tx.doctor.create({
              data: {
                hospitalId,
                userId: target.id,
                specialtyId: resolvedSpecialtyId,
              },
            });
          }
        } else if (nextRole === "STAFF" && target.doctor) {
          const apptCount = await tx.appointment.count({ where: { doctorId: target.doctor.id } });
          if (apptCount > 0) {
            throw new Error("DOCTOR_HAS_APPOINTMENTS");
          }
          await tx.doctor.delete({ where: { id: target.doctor.id } });
        }

        return tx.user.update({
          where: { id: target.id },
          data: {
            firstName: typeof firstName === "string" ? firstName.trim() : undefined,
            lastName: typeof lastName === "string" ? lastName.trim() : undefined,
            departmentId: nextDepartmentId,
            specialtyId: nextSpecialtyId,
            role: nextRole,
          },
          select: staffSelect,
        });
      });

      response.json(updated);
    } catch (error) {
      if (error instanceof Error && error.message === "DOCTOR_HAS_APPOINTMENTS") {
        response.status(409).json({
          error: "Cannot switch a doctor with existing appointments to non-doctor staff",
        });
        return;
      }
      console.error("Failed to update staff user:", error);
      response.status(500).json({ error: "Unable to update staff user" });
    }
  }
);

// ─── Tenant Doctor Directory (for patient booking dropdown) ───────────────────

router.get("/me/doctors", requireAuth, async (request, response) => {
  const doctors = await prisma.doctor.findMany({
    where: { hospitalId: request.auth!.hospitalId },
    select: {
      id: true,
      bio: true,
      specialty: { select: { id: true, name: true } },
      user: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          department: { select: { id: true, name: true } },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  response.json(doctors);
});

// ─── Patients: Registration, Check-In, Queue Scoping & Specialty Transfers ────

/**
 * GET /api/hospitals/me/patients
 * Scoped by the staff user's specialtyId when assigned, unless they hold patient:read_all or isSuperAdmin.
 */
router.get(
  "/me/patients",
  requireAuth,
  requireAnyPermission("patient:read", "patient:read_all"),
  async (request, response) => {
    const auth = request.auth!;
    const canReadAll = hasPermission(auth, "patient:read_all");
    const requestedSpecialtyId =
      typeof request.query.specialtyId === "string" && request.query.specialtyId.trim()
        ? request.query.specialtyId.trim()
        : undefined;

    const specialtyFilter =
      !canReadAll && auth.specialtyId ? auth.specialtyId : requestedSpecialtyId;

    const patients = await prisma.patient.findMany({
      where: {
        hospitalId: auth.hospitalId,
        ...(specialtyFilter ? { specialtyId: specialtyFilter } : {}),
      },
      include: patientDetailInclude,
      orderBy: [{ isCheckedIn: "desc" }, { checkedInAt: "desc" }, { createdAt: "desc" }],
    });

    response.json(patients);
  }
);

/**
 * POST /api/hospitals/me/patients
 * Register a patient (and optionally assign initial specialty / check in). Gated behind patient:create.
 */
router.post(
  "/me/patients",
  requireAuth,
  requirePermission("patient:create"),
  async (request, response) => {
    const auth = request.auth!;
    const { firstName, lastName, email, password, specialtyId, checkInNow, checkInNotes } =
      request.body as Record<string, unknown>;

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

    let validSpecialtyId: string | null = null;
    if (typeof specialtyId === "string" && specialtyId.trim()) {
      const specialty = await prisma.specialty.findUnique({ where: { id: specialtyId.trim() } });
      if (!specialty || specialty.hospitalId !== auth.hospitalId) {
        response.status(404).json({ error: "Selected specialty was not found in this hospital" });
        return;
      }
      validSpecialtyId = specialty.id;
    }

    const shouldCheckIn = Boolean(checkInNow);
    const notes = typeof checkInNotes === "string" && checkInNotes.trim() ? checkInNotes.trim() : null;

    try {
      const passwordHash = await bcrypt.hash(String(password), 10);

      const createdPatient = await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            hospitalId: auth.hospitalId,
            firstName: String(firstName).trim(),
            lastName: String(lastName).trim(),
            email: String(email).trim().toLowerCase(),
            passwordHash,
            role: "PATIENT",
            patient: {
              create: {
                hospitalId: auth.hospitalId,
                specialtyId: validSpecialtyId,
                isCheckedIn: shouldCheckIn,
                checkedInAt: shouldCheckIn ? new Date() : null,
                checkInNotes: notes,
              },
            },
          },
          include: { patient: true },
        });

        const patient = user.patient!;
        if (validSpecialtyId) {
          await tx.specialtyTransfer.create({
            data: {
              hospitalId: auth.hospitalId,
              patientId: patient.id,
              fromSpecialtyId: null,
              toSpecialtyId: validSpecialtyId,
              transferredById: auth.sub,
              reason: shouldCheckIn ? "Initial check-in assignment" : "Initial specialty assignment",
            },
          });
        }

        return tx.patient.findUniqueOrThrow({
          where: { id: patient.id },
          include: patientDetailInclude,
        });
      });

      response.status(201).json(createdPatient);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "P2002") {
        response.status(409).json({ error: "A user with that email already exists in this hospital" });
        return;
      }
      console.error("Failed to create patient:", error);
      response.status(500).json({ error: "Unable to register patient" });
    }
  }
);

/**
 * POST /api/hospitals/me/patients/:id/check-in
 * Check in an existing patient and assign/update their initial specialty. Gated behind patient:create.
 */
router.post(
  "/me/patients/:id/check-in",
  requireAuth,
  requirePermission("patient:create"),
  async (request, response) => {
    const auth = request.auth!;
    const patientId = getParamId(request.params.id);
    const { specialtyId, notes } = request.body as Record<string, unknown>;

    const existing = await prisma.patient.findUnique({ where: { id: patientId } });
    if (!existing || existing.hospitalId !== auth.hospitalId) {
      response.status(404).json({ error: "Patient not found" });
      return;
    }

    let nextSpecialtyId = existing.specialtyId;
    if (typeof specialtyId === "string" && specialtyId.trim()) {
      const specialty = await prisma.specialty.findUnique({ where: { id: specialtyId.trim() } });
      if (!specialty || specialty.hospitalId !== auth.hospitalId) {
        response.status(404).json({ error: "Selected specialty was not found in this hospital" });
        return;
      }
      nextSpecialtyId = specialty.id;
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (nextSpecialtyId && nextSpecialtyId !== existing.specialtyId) {
        await tx.specialtyTransfer.create({
          data: {
            hospitalId: auth.hospitalId,
            patientId,
            fromSpecialtyId: existing.specialtyId,
            toSpecialtyId: nextSpecialtyId,
            transferredById: auth.sub,
            reason: "Assigned at patient check-in",
          },
        });
      }

      return tx.patient.update({
        where: { id: patientId },
        data: {
          specialtyId: nextSpecialtyId,
          isCheckedIn: true,
          checkedInAt: new Date(),
          checkInNotes:
            notes === undefined
              ? existing.checkInNotes
              : typeof notes === "string" && notes.trim()
                ? notes.trim()
                : null,
        },
        include: patientDetailInclude,
      });
    });

    response.json(updated);
  }
);

/**
 * POST /api/hospitals/me/patients/:id/transfer-specialty
 * Transfer a patient from one specialty queue to another and log transfer history.
 * Gated behind patient:transfer_specialty.
 */
router.post(
  "/me/patients/:id/transfer-specialty",
  requireAuth,
  requirePermission("patient:transfer_specialty"),
  async (request, response) => {
    const auth = request.auth!;
    const patientId = getParamId(request.params.id);
    const { toSpecialtyId, reason } = request.body as Record<string, unknown>;

    if (typeof toSpecialtyId !== "string" || !toSpecialtyId.trim()) {
      response.status(400).json({ error: "toSpecialtyId is required" });
      return;
    }

    const [patient, targetSpecialty] = await Promise.all([
      prisma.patient.findUnique({ where: { id: patientId } }),
      prisma.specialty.findUnique({ where: { id: toSpecialtyId.trim() } }),
    ]);

    if (!patient || patient.hospitalId !== auth.hospitalId) {
      response.status(404).json({ error: "Patient not found" });
      return;
    }

    if (!targetSpecialty || targetSpecialty.hospitalId !== auth.hospitalId) {
      response.status(404).json({ error: "Target specialty not found in this hospital" });
      return;
    }

    if (
      !hasPermission(auth, "patient:read_all") &&
      auth.specialtyId &&
      patient.specialtyId !== auth.specialtyId
    ) {
      response.status(403).json({
        error: "You can only transfer patients currently assigned to your specialty",
      });
      return;
    }

    if (patient.specialtyId === targetSpecialty.id) {
      response.status(400).json({ error: "Patient is already assigned to that specialty" });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      await tx.specialtyTransfer.create({
        data: {
          hospitalId: auth.hospitalId,
          patientId: patient.id,
          fromSpecialtyId: patient.specialtyId,
          toSpecialtyId: targetSpecialty.id,
          transferredById: auth.sub,
          reason: typeof reason === "string" && reason.trim() ? reason.trim() : null,
        },
      });

      return tx.patient.update({
        where: { id: patient.id },
        data: { specialtyId: targetSpecialty.id },
        include: patientDetailInclude,
      });
    });

    response.json(updated);
  }
);

export default router;
