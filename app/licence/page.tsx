import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getLicenceStatus } from "@/lib/licence/licence";

/** Offline edition: activation screen showing this computer's Machine ID and the licence details. */
export default async function LicencePage({ searchParams }: { searchParams?: Promise<{ error?: string; notice?: string }> }) {
  await connection();
  const status = getLicenceStatus();
  if (!status.required) redirect("/dashboard");
  const query = (await searchParams) ?? {};
  const active = status.state === "active";

  return (
    <main className="auth-page">
      <section className="auth-card licence-card">
        <div className="auth-brand"><span className="brand-mark">IM</span><span>Invoice Management</span></div>
        <h1>{active ? "Licence" : status.state === "expired" ? "Renew your licence" : "Activate Invoice Management"}</h1>

        {query.error ? <p className="auth-error" role="alert">{query.error}</p> : null}
        {!active && status.reason ? <p className="notice">{status.reason}</p> : null}

        {status.payload ? (
          <dl className="licence-details">
            <div><dt>Licensed to</dt><dd>{status.payload.company}</dd></div>
            <div><dt>Phone</dt><dd>{status.payload.phone}</dd></div>
            {status.payload.email ? <div><dt>Email</dt><dd>{status.payload.email}</dd></div> : null}
            <div><dt>Licence no.</dt><dd>{status.payload.no}</dd></div>
            <div><dt>Valid until</dt><dd>{status.payload.expires ?? "Lifetime"}</dd></div>
          </dl>
        ) : null}

        <div className="machine-id">
          <span className="muted">This computer&apos;s Machine ID</span>
          <code>{status.machineId}</code>
          <small className="muted">Send this ID with your company name and phone number to your supplier to get a licence key.</small>
        </div>

        <form className="form" action="/api/licence" method="post">
          <div className="field">
            <label htmlFor="key">{active ? "Enter a new licence key (renewal)" : "Licence key"}</label>
            <textarea id="key" name="key" required rows={4} placeholder="IMLIC-…" spellCheck={false} autoComplete="off" />
          </div>
          <button className="button" type="submit">{active ? "Update licence" : "Activate"}</button>
        </form>

        {active ? <p className="auth-switch"><Link href="/dashboard">Back to the app</Link></p> : null}
      </section>
    </main>
  );
}
