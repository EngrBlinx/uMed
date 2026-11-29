import { Router } from "express";
import { prisma } from "../config/database.js";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

function parseDate(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

// All appointment/slot routes require a valid JWT whose hospitalId scopes the query.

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
      doctor: {
        select: {
          specialty: true,
          user: { select: { firstName: true, lastName: true } },
        },
      },
    },
  });

  response.json(slots);
});

/**
 * POST /api/appointments/slots
 * Create a new availability slot (doctor/admin only).
 */
router.post("/slots", requireAuth, async (request, response) => {
  const { auth } = request;
  if (auth!.role !== "DOCTOR" && auth!.role !== "ADMIN") {
    response.status(403).json({ error: "Only doctors or admins can create slots" });
    return;
  }

  const { doctorId, startsAt, endsAt } = request.body as Record<string, unknown>;
  const start = parseDate(startsAt);
  const end = parseDate(endsAt);

  if (typeof doctorId !== "string" || !start || !end || end <= start) {
    response
      .status(400)
      .json({ error: "doctorId, startsAt, and endsAt are required; endsAt must be later" });
    return;
  }

  // Ensure the doctor belongs to the same hospital
  const doctor = await prisma.doctor.findUnique({ where: { id: doctorId } });
  if (!doctor || doctor.hospitalId !== auth!.hospitalId) {
    response.status(404).json({ error: "Doctor not found in this hospital" });
    return;
  }

  const slot = await prisma.availabilitySlot.create({
    data: { hospitalId: auth!.hospitalId, doctorId, startsAt: start, endsAt: end },
  });

  response.status(201).json(slot);
});

// ─── Appointments ─────────────────────────────────────────────────────────────

/**
 * POST /api/appointments
 * Book an appointment for the signed-in patient.
 */
router.post("/", requireAuth, async (request, response) => {
  const { auth } = request;
  if (auth!.role !== "PATIENT") {
    response.status(403).json({ error: "Only patients can book appointments" });
    return;
  }

  const { availabilitySlotId, reason } = request.body as Record<string, unknown>;

  if (typeof availabilitySlotId !== "string") {
    response.status(400).json({ error: "availabilitySlotId is required" });
    return;
  }

  // patientId comes from the JWT — no need to trust client input
  const patientId = auth!.patientId;
  if (!patientId) {
    response.status(400).json({ error: "No patient profile found for this account" });
    return;
  }

  const slot = await prisma.availabilitySlot.findUnique({ where: { id: availabilitySlotId } });

  if (!slot || slot.hospitalId !== auth!.hospitalId) {
    response.status(404).json({ error: "Availability slot not found" });
    return;
  }

  try {
    const appointment = await prisma.appointment.create({
      data: {
        hospitalId: auth!.hospitalId,
        patientId,
        doctorId: slot.doctorId,
        availabilitySlotId,
        reason: typeof reason === "string" ? reason : undefined,
      },
      include: { doctor: true, availabilitySlot: true },
    });

    response.status(201).json(appointment);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "P2002") {
      response.status(409).json({ error: "This availability slot has already been booked" });
      return;
    }
    response.status(500).json({ error: "Unable to create appointment" });
  }
});

/**
 * GET /api/appointments/my
 * List appointments for the signed-in patient.
 */
router.get("/my", requireAuth, async (request, response) => {
  const { auth } = request;
  const patientId = auth!.patientId;

  if (!patientId) {
    response.status(400).json({ error: "No patient profile found for this account" });
    return;
  }

  const appointments = await prisma.appointment.findMany({
    where: { hospitalId: auth!.hospitalId, patientId },
    include: {
      doctor: {
        select: {
          specialty: true,
          user: { select: { firstName: true, lastName: true } },
        },
      },
      availabilitySlot: true,
    },
    orderBy: { availabilitySlot: { startsAt: "asc" } },
  });

  response.json(appointments);
});

export default router;
