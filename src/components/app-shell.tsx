import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShellClient, type ShellAccount } from "@/components/app-shell-client";
import { getLicenceStatus } from "@/lib/licence/licence";
import { getCurrentUser } from "@/lib/auth/session";
import { getTenantContextForUser, listActiveMemberships } from "@/lib/organisations/membership";

/** Loads the signed-in user's organisations and role, then renders the client sidebar layout. */
export async function AppShell({ children }: { children: React.ReactNode }) {
  // Offline edition: nothing opens until this copy is activated with a licence for this computer.
  const licence = getLicenceStatus();
  if (licence.required && (licence.state === "missing" || licence.state === "invalid")) redirect("/licence");
  const user = await getCurrentUser();
  let account: ShellAccount | null = null;

  if (user) {
    const [context, memberships] = await Promise.all([
      getTenantContextForUser(user.id),
      listActiveMemberships(user.id)
    ]);
    account = {
      displayName: user.name || user.email,
      role: context?.role ?? null,
      activeOrganisationId: context?.organisationId ?? null,
      organisations: memberships.map((membership) => ({ id: membership.organisationId, name: membership.organisation.name }))
    };
  }

  const licenceBar = licence.required && licence.payload ? (
    <div className={licence.state === "expired" || (licence.daysLeft !== null && licence.daysLeft <= 30) ? "licence-bar warning" : "licence-bar"}>
      <span>
        Licensed to <strong>{licence.payload.company}</strong>
        {licence.state === "expired"
          ? ` · licence ended ${licence.payload.expires} — read-only until renewed`
          : licence.payload.expires
            ? ` · valid until ${licence.payload.expires}${licence.daysLeft !== null && licence.daysLeft <= 30 ? ` (${licence.daysLeft} days left)` : ""}`
            : " · lifetime licence"}
      </span>
      <Link href="/settings?tab=licence">Licence</Link>
    </div>
  ) : null;

  return <AppShellClient account={account}>{licenceBar}{children}</AppShellClient>;
}
