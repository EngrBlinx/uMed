import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "../config/database.js";

const JWT_SECRET = process.env.JWT_SECRET ?? "dev-secret-change-in-production";

export interface JwtTokenPayload {
  sub: string;
  hospitalId: string;
  role: string;
}

export interface AuthContext {
  sub: string;
  hospitalId: string;
  role: string;
  isSuperAdmin: boolean;
  departmentId: string | null;
  specialtyId: string | null;
  permissions: string[];
  patientId?: string;
  doctorId?: string;
}

export interface SelectionPayload {
  purpose: "hospital-select";
  email: string;
  hospitalIds: string[];
}

/** Extends Express Request with the live authenticated user context */
declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function signToken(payload: JwtTokenPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: "7d" });
}

export function signSelectionToken(email: string, hospitalIds: string[]): string {
  const payload: SelectionPayload = { purpose: "hospital-select", email, hospitalIds };
  return jwt.sign(payload, JWT_SECRET, { expiresIn: "10m" });
}

export function verifySelectionToken(token: string): SelectionPayload | null {
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as Partial<SelectionPayload>;
    if (
      decoded.purpose !== "hospital-select" ||
      typeof decoded.email !== "string" ||
      !Array.isArray(decoded.hospitalIds)
    ) {
      return null;
    }
    return {
      purpose: "hospital-select",
      email: decoded.email,
      hospitalIds: decoded.hospitalIds.filter((id): id is string => typeof id === "string"),
    };
  } catch {
    return null;
  }
}

export function hasPermission(auth: AuthContext, permissionKey: string): boolean {
  return auth.isSuperAdmin || auth.permissions.includes(permissionKey);
}

export function hasAnyPermission(auth: AuthContext, permissionKeys: string[]): boolean {
  return auth.isSuperAdmin || permissionKeys.some((key) => auth.permissions.includes(key));
}

/**
 * Middleware: verifies Bearer JWT and hydrates live tenant, department permissions,
 * specialtyId, and isSuperAdmin from the database so department edits take effect immediately.
 */
export async function requireAuth(
  request: Request,
  response: Response,
  next: NextFunction
): Promise<void> {
  const header = request.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    response.status(401).json({ error: "Authentication required" });
    return;
  }

  let decoded: Partial<JwtTokenPayload>;
  try {
    decoded = jwt.verify(header.slice(7), JWT_SECRET) as Partial<JwtTokenPayload>;
  } catch {
    response.status(401).json({ error: "Invalid or expired token" });
    return;
  }

  if (!decoded.sub || !decoded.hospitalId) {
    response.status(401).json({ error: "Invalid token" });
    return;
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: decoded.sub },
      include: {
        department: {
          include: {
            permissions: {
              include: { permission: { select: { key: true } } },
            },
          },
        },
        patient: { select: { id: true } },
        doctor: { select: { id: true } },
      },
    });

    if (!user || user.hospitalId !== decoded.hospitalId) {
      response.status(401).json({ error: "Invalid session" });
      return;
    }

    request.auth = {
      sub: user.id,
      hospitalId: user.hospitalId,
      role: user.role,
      isSuperAdmin: user.isSuperAdmin,
      departmentId: user.departmentId,
      specialtyId: user.specialtyId,
      permissions: user.department
        ? user.department.permissions.map((dp) => dp.permission.key)
        : [],
      patientId: user.patient?.id,
      doctorId: user.doctor?.id,
    };

    next();
  } catch (error) {
    console.error("Auth hydration error:", error);
    response.status(500).json({ error: "Unable to verify session" });
  }
}

/** Middleware factory: requires a specific permission key (Super Admins bypass). */
export function requirePermission(permissionKey: string) {
  return (request: Request, response: Response, next: NextFunction): void => {
    if (!request.auth || !hasPermission(request.auth, permissionKey)) {
      response.status(403).json({
        error: `Missing required permission: ${permissionKey}`,
      });
      return;
    }
    next();
  };
}

/** Middleware factory: requires at least one of the listed permission keys (Super Admins bypass). */
export function requireAnyPermission(...permissionKeys: string[]) {
  return (request: Request, response: Response, next: NextFunction): void => {
    if (!request.auth || !hasAnyPermission(request.auth, permissionKeys)) {
      response.status(403).json({
        error: `Missing one of required permissions: ${permissionKeys.join(", ")}`,
      });
      return;
    }
    next();
  };
}
