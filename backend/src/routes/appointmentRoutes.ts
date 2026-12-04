import { Router } from "express";
import { prisma } from "../config/database.js";
import {
  hasAnyPermission,
  hasPermission,
  requireAnyPermission,
  requireAuth,
  requirePermission,
} from "../middleware/auth.js";

const router = Router();

const VALID_STATUSES = new Set(["BOOKED", "CHECKED_IN", "COMPLETED", "CANCELLED", "NO_SHOW"]);

function parseDate(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const doctorSlotSelect = {
  specialty: { select: { id: true, name: true } },
  user: {
    select: {
      firstName: true,
      lastName: true,
      department: { select: { id: true, name: true } },
    },
  },
} as const;

// ─── Availability Slots ───────────────────────────────────────────────────────

/**
 * GET /api/appointments/slots
 * List open slots for the authenticated user's hospital.
 */
router.get("/slots", requireAuth, async (request, response) => {
  const { hospitalId } = request.auth!;
  const doctorId = typeof request.query.doctorId === "string" ? request.query.doctorId : undefined;
  const from = request.query.from ? parseDate(request.query.from) : null;
  const to = request.query.to ? parseDate(request.query.to) : null;

  if ((request.query.from && !from) || (request.query.to && !to)) {
    response.status(400).json({ error: "from and to must be valid ISO dates" });
    return;
  }

  const slots = await prisma.availabilitySlot.findMany({
    where: {
      hospitalId,
      doctorId,
      startsAt: {
        gte: from ?? undefined,
        lt: to ?? undefined,
      },
      appointment: null,
    },
    orderBy: { startsAt: "asc" },
    include: {
      doctor: { select: doctorSlotSelect },
    },
  });

  response.json(slots);
});

/**
 * POST /api/appointments/slots
 * Publish an availability slot. Gated behind slot:manage (Super Admins bypass).
 */
router.post(
  "/slots",
  requireAuth,
  requirePermission("slot:manage"),
  async (request, response) => {
    const auth = request.auth!;
    const { doctorId: bodyDoctorId, startsAt, endsAt } = request.body as Record<string, unknown>;
    const start = parseDate(startsAt);
    const end = parseDate(endsAt);

    const doctorId =
      auth.doctorId && (!bodyDoctorId || typeof bodyDoctorId !== "string")
        ? auth.doctorId
        : typeof bodyDoctorId === "string"
          ? bodyDoctorId
          : auth.doctorId;

    if (!doctorId) {
      response.status(400).json({ error: "A doctor profile or doctorId is required" });
      return;
    }

    if (!start || !end || end <= start) {
      response.status(400).json({ error: "startsAt and endsAt are required; endsAt must be later" });
      return;
    }

    const doctor = await prisma.doctor.findUnique({ where: { id: doctorId } });
    if (!doctor || doctor.hospitalId !== auth.hospitalId) {
      response.status(404).json({ error: "Doctor not found in this hospital" });
      return;
    }

    try {
      const slot = await prisma.availabilitySlot.create({
        data: { hospitalId: auth.hospitalId, doctorId, startsAt: start, endsAt: end },
        include: {
          doctor: { select: doctorSlotSelect },
        },
      });

      response.status(201).json(slot);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "P2002") {
        response.status(409).json({ error: "That availability slot already exists" });
        return;
      }
      console.error("Failed to create slot:", error);
      response.status(500).json({ error: "Unable to create availability slot" });
    }
  }
);

// ─── Appointments ─────────────────────────────────────────────────────────────

/**
 * POST /api/appointments
 * Book an appointment for the signed-in patient.
 */
router.post("/", requireAuth, async (request, response) => {
  const auth = request.auth!;
  if (auth.role !== "PATIENT" || !auth.patientId) {
    response.status(403).json({ error: "Only patients can book appointments" });
    return;
  }

  const { availabilitySlotId, reason } = request.body as Record<string, unknown>;

  if (typeof availabilitySlotId !== "string") {
    response.status(400).json({ error: "availabilitySlotId is required" });
    return;
  }

  const slot = await prisma.availabilitySlot.findUnique({ where: { id: availabilitySlotId } });
  if (!slot || slot.hospitalId !== auth.hospitalId) {
    response.status(404).json({ error: "Availability slot not found" });
    return;
  }

  try {
    const appointment = await prisma.appointment.create({
      data: {
        hospitalId: auth.hospitalId,
        patientId: auth.patientId,
        doctorId: slot.doctorId,
        availabilitySlotId,
        reason: typeof reason === "string" && reason.trim() ? reason.trim() : undefined,
      },
      include: { doctor: true, availabilitySlot: true },
    });

    response.status(201).json(appointment);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "P2002") {
      response.status(409).json({ error: "This availability slot has already been booked" });
      return;
    }
    console.error("Failed to create appointment:", error);
    response.status(500).json({ error: "Unable to create appointment" });
  }
});

/**
 * GET /api/appointments/my
 * List appointments for the signed-in patient.
 */
router.get("/my", requireAuth, async (request, response) => {
  const auth = request.auth!;
  if (!auth.patientId) {
    response.status(403).json({ error: "Patient profile required" });
    return;
  }

  const appointments = await prisma.appointment.findMany({
    where: { hospitalId: auth.hospitalId, patientId: auth.patientId },
    include: {
      doctor: { select: doctorSlotSelect },
      availabilitySlot: true,
    },
    orderBy: { availabilitySlot: { startsAt: "asc" } },
  });

  response.json(appointments);
});

/**
 * GET /api/appointments/queue
 * List clinical appointments scoped by the staff user's specialtyId when assigned
 * (unless they hold patient:read_all or isSuperAdmin).
 */
router.get(
  "/queue",
  requireAuth,
  requireAnyPermission("patient:read", "patient:read_all", "patient:create", "appointment:manage"),
  async (request, response) => {
    const auth = request.auth!;
    const canReadAll = hasPermission(auth, "patient:read_all");

    const appointments = await prisma.appointment.findMany({
      where: {
        hospitalId: auth.hospitalId,
        ...(!canReadAll && auth.specialtyId
          ? {
              OR: [
                { doctor: { specialtyId: auth.specialtyId } },
                { patient: { specialtyId: auth.specialtyId } },
              ],
            }
          : {}),
      },
      include: {
        doctor: { select: doctorSlotSelect },
        patient: {
          select: {
            id: true,
            specialty: { select: { id: true, name: true } },
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
        availabilitySlot: true,
      },
      orderBy: { availabilitySlot: { startsAt: "asc" } },
    });

    response.json(appointments);
  }
);

/**
 * PATCH /api/appointments/:id/status
 * Checking in requires patient:create or appointment:manage.
 * Other status updates require appointment:manage (Super Admins bypass).
 */
router.patch("/:id/status", requireAuth, async (request, response) => {
  const auth = request.auth!;
  const appointmentId = Array.isArray(request.params.id) ? request.params.id[0] : request.params.id;
  const { status } = request.body as Record<string, unknown>;

  if (typeof status !== "string" || !VALID_STATUSES.has(status)) {
    response.status(400).json({ error: "Invalid appointment status" });
    return;
  }

  const allowed =
    status === "CHECKED_IN"
      ? hasAnyPermission(auth, ["patient:create", "appointment:manage"])
      : hasPermission(auth, "appointment:manage");

  if (!allowed) {
    response.status(403).json({
      error:
        status === "CHECKED_IN"
          ? "Missing required permission: patient:create or appointment:manage"
          : "Missing required permission: appointment:manage",
    });
    return;
  }

  const existing = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: { doctor: true, patient: true },
  });

  if (!existing || existing.hospitalId !== auth.hospitalId) {
    response.status(404).json({ error: "Appointment not found" });
    return;
  }

  if (
    !hasPermission(auth, "patient:read_all") &&
    auth.specialtyId &&
    existing.doctor.specialtyId !== auth.specialtyId &&
    existing.patient.specialtyId !== auth.specialtyId
  ) {
    response.status(403).json({ error: "Appointment is outside your assigned specialty" });
    return;
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (status === "CHECKED_IN" && !existing.patient.isCheckedIn) {
      await tx.patient.update({
        where: { id: existing.patientId },
        data: {
          isCheckedIn: true,
          checkedInAt: new Date(),
          specialtyId: existing.patient.specialtyId ?? existing.doctor.specialtyId,
        },
      });
    }

    return tx.appointment.update({
      where: { id: appointmentId },
      data: {
        status: status as "BOOKED" | "CHECKED_IN" | "COMPLETED" | "CANCELLED" | "NO_SHOW",
      },
    });
  });

  response.json(updated);
});

export default router;
