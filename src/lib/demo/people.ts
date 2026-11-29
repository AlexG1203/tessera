/**
 * The seven demo identities (blueprint section 12). Shared by the seed script and the login page's demo panel, so the
 * list lives in app code and build scripts depend on it, never the other way round.
 * These accounts exist only in demo/local databases; the seed refuses production.
 */
export type OrgKey = "nocturne" | "halcyon" | "stage" | "carpathian" | "saltwave";

export interface PersonSeed {
  key: string;
  email: string;
  name: string;
  org?: OrgKey;
  orgRole?: "owner" | "manager" | "viewer";
  staffEvent?: string;
  staffRole?: "scanner" | "lead";
  admin?: boolean;
}

export const PEOPLE: PersonSeed[] = [
  { key: "maya", email: "maya@demo.tessera.test", name: "Maya Rusu" },
  { key: "luca", email: "luca@demo.tessera.test", name: "Luca Popa" },
  { key: "dani", email: "dani@nocturne.demo.test", name: "Dani Marin", org: "nocturne", orgRole: "owner" },
  { key: "sara", email: "sara@nocturne.demo.test", name: "Sara Ionescu", org: "nocturne", orgRole: "manager" },
  { key: "mihai", email: "mihai@nocturne.demo.test", name: "Mihai Stoica", org: "nocturne", orgRole: "viewer" },
  { key: "tudor", email: "tudor@nocturne.demo.test", name: "Tudor Vasile", staffEvent: "nocturne", staffRole: "lead" },
  { key: "ioana", email: "ioana@eps.demo.test", name: "Ioana Pop", admin: true },
];
