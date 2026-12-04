-- Static Permission table, DepartmentPermission join table, dynamic Specialty model,
-- User.isSuperAdmin + User.specialtyId, Patient check-in/specialty queue + SpecialtyTransfer history

-- CreateTable: Permission
CREATE TABLE "Permission" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Permission_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Permission_key_key" ON "Permission"("key");

-- AlterTable: Department
ALTER TABLE "Department" ADD COLUMN "description" TEXT;

-- CreateTable: DepartmentPermission
CREATE TABLE "DepartmentPermission" (
    "id" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "permissionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DepartmentPermission_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DepartmentPermission_departmentId_permissionId_key" ON "DepartmentPermission"("departmentId", "permissionId");
CREATE INDEX "DepartmentPermission_permissionId_idx" ON "DepartmentPermission"("permissionId");

ALTER TABLE "DepartmentPermission" ADD CONSTRAINT "DepartmentPermission_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DepartmentPermission" ADD CONSTRAINT "DepartmentPermission_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "Permission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable: Specialty
CREATE TABLE "Specialty" (
    "id" TEXT NOT NULL,
    "hospitalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Specialty_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Specialty_hospitalId_name_key" ON "Specialty"("hospitalId", "name");
CREATE INDEX "Specialty_hospitalId_idx" ON "Specialty"("hospitalId");

ALTER TABLE "Specialty" ADD CONSTRAINT "Specialty_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable: User
ALTER TABLE "User" ADD COLUMN "isSuperAdmin" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "specialtyId" TEXT;
ALTER TABLE "User" DROP COLUMN IF EXISTS "specialty";

CREATE INDEX "User_hospitalId_specialtyId_idx" ON "User"("hospitalId", "specialtyId");
ALTER TABLE "User" ADD CONSTRAINT "User_specialtyId_fkey" FOREIGN KEY ("specialtyId") REFERENCES "Specialty"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill any existing onboarding ADMIN without a department as Super Admin
UPDATE "User" SET "isSuperAdmin" = true WHERE "role" = 'ADMIN' AND "departmentId" IS NULL;

-- AlterTable: Doctor
DROP INDEX IF EXISTS "Doctor_hospitalId_specialty_idx";
ALTER TABLE "Doctor" ADD COLUMN "specialtyId" TEXT;
ALTER TABLE "Doctor" DROP COLUMN IF EXISTS "specialty";

CREATE INDEX "Doctor_hospitalId_specialtyId_idx" ON "Doctor"("hospitalId", "specialtyId");
ALTER TABLE "Doctor" ADD CONSTRAINT "Doctor_specialtyId_fkey" FOREIGN KEY ("specialtyId") REFERENCES "Specialty"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable: Patient
ALTER TABLE "Patient" ADD COLUMN "specialtyId" TEXT;
ALTER TABLE "Patient" ADD COLUMN "isCheckedIn" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Patient" ADD COLUMN "checkedInAt" TIMESTAMP(3);
ALTER TABLE "Patient" ADD COLUMN "checkInNotes" TEXT;

CREATE INDEX "Patient_hospitalId_specialtyId_idx" ON "Patient"("hospitalId", "specialtyId");
ALTER TABLE "Patient" ADD CONSTRAINT "Patient_specialtyId_fkey" FOREIGN KEY ("specialtyId") REFERENCES "Specialty"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable: SpecialtyTransfer
CREATE TABLE "SpecialtyTransfer" (
    "id" TEXT NOT NULL,
    "hospitalId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "fromSpecialtyId" TEXT,
    "toSpecialtyId" TEXT NOT NULL,
    "transferredById" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SpecialtyTransfer_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SpecialtyTransfer_hospitalId_patientId_createdAt_idx" ON "SpecialtyTransfer"("hospitalId", "patientId", "createdAt");

ALTER TABLE "SpecialtyTransfer" ADD CONSTRAINT "SpecialtyTransfer_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SpecialtyTransfer" ADD CONSTRAINT "SpecialtyTransfer_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SpecialtyTransfer" ADD CONSTRAINT "SpecialtyTransfer_fromSpecialtyId_fkey" FOREIGN KEY ("fromSpecialtyId") REFERENCES "Specialty"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SpecialtyTransfer" ADD CONSTRAINT "SpecialtyTransfer_toSpecialtyId_fkey" FOREIGN KEY ("toSpecialtyId") REFERENCES "Specialty"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SpecialtyTransfer" ADD CONSTRAINT "SpecialtyTransfer_transferredById_fkey" FOREIGN KEY ("transferredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
