import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.js";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is not configured");
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

async function main() {
  const devPassword = await bcrypt.hash("development-only-password", 10);

  // ── Create the demo hospital tenant ─────────────────────────────────────────
  const hospital = await prisma.hospital.upsert({
    where: { slug: "city-general" },
    update: {},
    create: {
      name: "City General Hospital",
      slug: "city-general",
      contactEmail: "admin@citygeneral.local",
    },
  });

  console.log(`Hospital: ${hospital.name} (slug: ${hospital.slug})`);

  // ── Admin user ───────────────────────────────────────────────────────────────
  await prisma.user.upsert({
    where: { hospitalId_email: { hospitalId: hospital.id, email: "admin@citygeneral.local" } },
    update: { passwordHash: devPassword },
    create: {
      hospitalId: hospital.id,
      email: "admin@citygeneral.local",
      passwordHash: devPassword,
      firstName: "Sam",
      lastName: "Admin",
      role: "ADMIN",
    },
  });

  // ── Doctor ───────────────────────────────────────────────────────────────────
  const doctorUser = await prisma.user.upsert({
    where: { hospitalId_email: { hospitalId: hospital.id, email: "doctor@citygeneral.local" } },
    update: { passwordHash: devPassword },
    create: {
      hospitalId: hospital.id,
      email: "doctor@citygeneral.local",
      passwordHash: devPassword,
      firstName: "Maya",
      lastName: "Okafor",
      role: "DOCTOR",
    },
  });

  const doctor = await prisma.doctor.upsert({
    where: { userId: doctorUser.id },
    update: {},
    create: {
      hospitalId: hospital.id,
      userId: doctorUser.id,
      specialty: "General Practice",
      bio: "Thoughtful primary care for every stage of life.",
    },
  });

  // ── Patient ──────────────────────────────────────────────────────────────────
  const patientUser = await prisma.user.upsert({
    where: { hospitalId_email: { hospitalId: hospital.id, email: "patient@citygeneral.local" } },
    update: { passwordHash: devPassword },
    create: {
      hospitalId: hospital.id,
      email: "patient@citygeneral.local",
      passwordHash: devPassword,
      firstName: "Amina",
      lastName: "Mensah",
      role: "PATIENT",
    },
  });

  const patient = await prisma.patient.upsert({
    where: { userId: patientUser.id },
    update: {},
    create: {
      hospitalId: hospital.id,
      userId: patientUser.id,
    },
  });

  // ── Availability Slots ───────────────────────────────────────────────────────
  const now = new Date();
  const slots = Array.from({ length: 6 }, (_, index) => {
    const startsAt = new Date(now);
    startsAt.setDate(now.getDate() + Math.floor(index / 2) + 1);
    startsAt.setHours(9 + (index % 2) * 2, 0, 0, 0);
    const endsAt = new Date(startsAt);
    endsAt.setMinutes(30);
    return { hospitalId: hospital.id, doctorId: doctor.id, startsAt, endsAt };
  });

  await prisma.availabilitySlot.createMany({ data: slots, skipDuplicates: true });

  console.log(`Doctor  : ${doctorUser.email}`);
  console.log(`Patient : ${patientUser.email}  (id: ${patient.id})`);
  console.log(`Slots   : ${slots.length} added`);
  console.log(`Password: development-only-password  (all seed accounts)`);
  console.log(`\nSign in at: POST /api/hospitals/city-general/auth/sign-in`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
