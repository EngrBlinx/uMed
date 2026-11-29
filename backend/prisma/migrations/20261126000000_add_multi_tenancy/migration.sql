-- Multi-tenancy migration: add Hospital (tenant) table and hospitalId FK to all models

-- CreateTable: Hospital
CREATE TABLE "Hospital" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "logoUrl" TEXT,
    "contactEmail" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Hospital_pkey" PRIMARY KEY ("id")
);

-- Hospital slug must be unique (used as the tenant URL path)
CREATE UNIQUE INDEX "Hospital_slug_key" ON "Hospital"("slug");
CREATE INDEX "Hospital_slug_idx" ON "Hospital"("slug");

-- Add hospitalId to User
ALTER TABLE "User" ADD COLUMN "hospitalId" TEXT NOT NULL DEFAULT '';
-- Drop old global email uniqueness; replace with per-tenant uniqueness
DROP INDEX "User_email_key";
DROP INDEX "User_role_idx";
CREATE UNIQUE INDEX "User_hospitalId_email_key" ON "User"("hospitalId", "email");
CREATE INDEX "User_hospitalId_role_idx" ON "User"("hospitalId", "role");

-- Add hospitalId to Doctor
ALTER TABLE "Doctor" ADD COLUMN "hospitalId" TEXT NOT NULL DEFAULT '';
DROP INDEX "Doctor_specialty_idx";
CREATE INDEX "Doctor_hospitalId_specialty_idx" ON "Doctor"("hospitalId", "specialty");

-- Add hospitalId to Patient
ALTER TABLE "Patient" ADD COLUMN "hospitalId" TEXT NOT NULL DEFAULT '';
CREATE INDEX "Patient_hospitalId_idx" ON "Patient"("hospitalId");

-- Add hospitalId to AvailabilitySlot
ALTER TABLE "AvailabilitySlot" ADD COLUMN "hospitalId" TEXT NOT NULL DEFAULT '';
DROP INDEX "AvailabilitySlot_doctorId_startsAt_idx";
CREATE INDEX "AvailabilitySlot_hospitalId_startsAt_idx" ON "AvailabilitySlot"("hospitalId", "startsAt");

-- Add hospitalId to Appointment
ALTER TABLE "Appointment" ADD COLUMN "hospitalId" TEXT NOT NULL DEFAULT '';
DROP INDEX "Appointment_patientId_status_idx";
DROP INDEX "Appointment_doctorId_status_idx";
CREATE INDEX "Appointment_hospitalId_patientId_status_idx" ON "Appointment"("hospitalId", "patientId", "status");
CREATE INDEX "Appointment_hospitalId_doctorId_status_idx" ON "Appointment"("hospitalId", "doctorId", "status");

-- AddForeignKey: Hospital
ALTER TABLE "User" ADD CONSTRAINT "User_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Doctor" ADD CONSTRAINT "Doctor_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Patient" ADD CONSTRAINT "Patient_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AvailabilitySlot" ADD CONSTRAINT "AvailabilitySlot_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE CASCADE ON UPDATE CASCADE;
