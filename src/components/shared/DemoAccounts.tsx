import { PEOPLE } from "@/lib/demo/people";

/**
 * Demo credentials, rendered ONLY outside production (the caller checks APP_ENV). They exist only in demo and local
 * databases: the seed refuses production and the production env guard forbids demo flags.
 */
export function DemoAccounts({ password }: { password: string }) {
  const rows = PEOPLE.filter((p) => !p.admin);
  return (
    <details className="rounded-sm border border-sand bg-surface p-3 text-sm">
      <summary className="cursor-pointer font-medium text-ink">Demo accounts (prototype only)</summary>
      <p className="mt-2 text-text-secondary">
        Fictional people in a demo database. Password for all: <code className="font-mono text-ink">{password}</code>
      </p>
      <ul className="mt-2 space-y-1">
        {rows.map((p) => (
          <li key={p.key} className="flex flex-wrap justify-between gap-x-3">
            <span className="font-mono text-ink">{p.email}</span>
            <span className="text-text-secondary">
              {p.orgRole ? `Studio ${p.orgRole}` : p.staffRole ? `Door ${p.staffRole}` : "Attendee"}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
