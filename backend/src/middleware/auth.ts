import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";

const JWT_SECRET = process.env.JWT_SECRET ?? "dev-secret-change-in-production";

export interface AuthPayload {
  sub: string;       // userId
  hospitalId: string;
  role: string;
  patientId?: string;
  doctorId?: string;
}

/** Extends Express Request with the decoded JWT payload */
declare global {
  namespace Express {
    interface Request {
      auth?: AuthPayload;
    }
  }
}

export function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: "7d" });
}

/** Middleware: requires a valid Bearer JWT. Attaches payload to req.auth. */
export function requireAuth(request: Request, response: Response, next: NextFunction): void {
  const header = request.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    response.status(401).json({ error: "Authentication required" });
    return;
  }
  try {
    request.auth = jwt.verify(header.slice(7), JWT_SECRET) as AuthPayload;
    next();
  } catch {
    response.status(401).json({ error: "Invalid or expired token" });
  }
}

/** Middleware: like requireAuth but only checks for a valid token when present */
export function optionalAuth(request: Request, _response: Response, next: NextFunction): void {
  const header = request.headers.authorization;
  if (header?.startsWith("Bearer ")) {
    try {
      request.auth = jwt.verify(header.slice(7), JWT_SECRET) as AuthPayload;
    } catch {
      // ignore invalid token for optional auth
    }
  }
  next();
}
