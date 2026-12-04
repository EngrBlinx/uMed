import { prisma } from "./database.js";

export interface PermissionDefinition {
  key: string;
  label: string;
  description: string;
  category: string;
}

export const STATIC_PERMISSIONS: readonly PermissionDefinition[] = [
  {
    key: "department:manage",
    label: "Manage Departments",
    description: "Create, edit, and delete hospital departments and assign their permissions",
    category: "Administration",
  },
  {
    key: "specialty:manage",
    label: "Manage Specialties",
    description: "Create, edit, and delete clinical specialties (e.g. Cardiology, Gynaecology)",
    category: "Administration",
  },
  {
    key: "user:manage",
    label: "Manage Staff Users",
    description: "Create and edit hospital staff accounts and assign departments and specialties",
    category: "Administration",
  },
  {
    key: "patient:create",
    label: "Patient Registration & Check-In",
    description: "Register patients, assign an initial specialty, and check patients in",
    category: "Patient Intake",
  },
  {
    key: "patient:read",
    label: "View Specialty Patients",
    description: "View patients and queues scoped to the staff user's assigned specialty",
    category: "Clinical",
  },
  {
    key: "patient:read_all",
    label: "View All Hospital Patients",
    description: "View all patients and queues across every specialty in the hospital",
    category: "Clinical",
  },
  {
    key: "patient:transfer_specialty",
    label: "Transfer Patient Specialty",
    description: "Transfer a patient from one specialty queue to another with transfer history",
    category: "Clinical",
  },
  {
    key: "appointment:manage",
    label: "Manage Clinical Appointments",
    description: "Update appointment statuses (complete, cancel, no-show) and manage visits",
    category: "Clinical",
  },
  {
    key: "slot:manage",
    label: "Manage Availability Slots",
    description: "Publish and manage doctor appointment availability slots",
    category: "Clinical",
  },
] as const;

let syncPromise: Promise<void> | null = null;

/** Upsert all static code-defined permissions into the Permission table. */
export function syncPermissions(): Promise<void> {
  if (!syncPromise) {
    syncPromise = Promise.all(
      STATIC_PERMISSIONS.map((perm) =>
        prisma.permission.upsert({
          where: { key: perm.key },
          update: {
            label: perm.label,
            description: perm.description,
            category: perm.category,
          },
          create: {
            key: perm.key,
            label: perm.label,
            description: perm.description,
            category: perm.category,
          },
        })
      )
    )
      .then(() => undefined)
      .catch((error) => {
        syncPromise = null;
        throw error;
      });
  }
  return syncPromise;
}
