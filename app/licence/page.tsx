import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db/prisma";
import { getLicenceStatus } from "@/lib/licence/licence";
import { PasswordInput } from "@/components/password-input";

export const metadata: Metadata = { title: "Licence" };

/** Offline edition: activation screen showing this computer's Machine ID and the licence details. */
export default async function LicencePage({ searchParams }: { searchParams?: Promise<{ error?: string; notice?: string }> }) {
  await connection();
  const status = getLicenceStatus();
  if (!status.required) redirect("/dashboard");
  const query = (await searchParams) ?? {};
  const active = status.state === "active";
  // First activation also sets up the login (renewing an expired licence only needs the key).
  const askLogin = status.state === "missing" || status.state === "invalid";
  const hasAccounts = askLogin ? (await prisma.user.count()) > 0 : true;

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
          {askLogin ? (
            <>
              <h2 className="licence-login-title">{hasAccounts ? "Your login" : "Create your login"}</h2>
              <p className="muted">
                {hasAccounts
                  ? "Enter the email you sign in with and choose a password. You will be signed in after activation."
                  : "This becomes the owner account. You will sign in with this email and password."}
              </p>
              {hasAccounts ? null : <div className="field"><label htmlFor="name">Your name</label><input id="name" name="name" maxLength={160} autoComplete="name" /></div>}
              <div className="field"><label htmlFor="email">Email address</label><input id="email" name="email" type="email" required autoComplete="username" /></div>
              <div className="field"><label htmlFor="password">{hasAccounts ? "New password" : "Password"}</label><PasswordInput id="password" name="password" required minLength={10} maxLength={128} autoComplete="new-password" /></div>
              <div className="field"><label htmlFor="confirmPassword">Type the password again</label><PasswordInput id="confirmPassword" name="confirmPassword" required minLength={10} maxLength={128} autoComplete="new-password" /></div>
            </>
          ) : null}
          <button className="button" type="submit">{active ? "Update licence" : askLogin ? "Activate and sign in" : "Activate"}</button>
        </form>

        {active ? <p className="auth-switch"><Link href="/dashboard">Back to the app</Link></p> : null}
      </section>
    </main>
  );
}
