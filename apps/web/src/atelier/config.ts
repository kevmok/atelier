import { profile } from "./profile";

export const ATELIER_API = `http://127.0.0.1:${profile.queuePort}`;

export function hasIntegration(name: string): boolean {
  return profile.integrations.some((app) => app.trim().toLowerCase() === name.toLowerCase());
}
