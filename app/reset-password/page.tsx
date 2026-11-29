import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { licenceRequired } from "@/lib/licence/licence";
import { PasswordInput } from "@/components/password-input";

export const metadata: Metadata = { title: "Set a new password" };

/** Offline edition: forgotten password. The licence key proves the person is the licence holder. */
export default async function ResetPasswordPage({ searchParams }: { searchParams?: Promise<{ error?: string }> }) {
  await connection();
  if (!licenceRequired()) redirect("/login");
  const query = (await searchParams) ?? {};

  return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="auth-brand"><span className="brand-mark">IM</span><span>Invoice Management</span></div>
        <h1>Set a new password</h1>
        <p className="muted">Enter your licence key to prove this is your copy, then choose a new password.</p>
        {query.error ? <p className="auth-error" role="alert">{query.error}</p> : null}
        <form className="form" action="/api/auth/reset-password" method="post">
          <div className="field">
            <label htmlFor="key">Licence key</label>
            <textarea id="key" name="key" required rows={4} placeholder="IMLIC-…" spellCheck={false} autoComplete="off" />
            <small className="muted">The key your supplier sent you (the one used to activate this copy).</small>
          </div>
          <div className="field"><label htmlFor="email">Email address</label><input id="email" name="email" type="email" required autoComplete="username" /></div>
          <div className="field"><label htmlFor="password">New password</label><PasswordInput id="password" name="password" required minLength={10} maxLength={128} autoComplete="new-password" /></div>
          <div className="field"><label htmlFor="confirmPassword">Type the new password again</label><PasswordInput id="confirmPassword" name="confirmPassword" required minLength={10} maxLength={128} autoComplete="new-password" /></div>
          <label className="checkbox"><input type="checkbox" name="turnOffTwoFactor" /> Also turn off two-factor sign-in (only if your phone or authenticator app is lost)</label>
          <button className="button" type="submit">Change password</button>
        </form>
        <p className="auth-switch"><Link href="/login">Back to sign in</Link></p>
      </section>
    </main>
  );
}
