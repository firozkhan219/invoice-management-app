import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { isRegistrationOpen } from "@/lib/auth/auth-service";
import { licenceRequired } from "@/lib/licence/licence";

export default async function HomePage() {
  await connection();
  // Offline edition: open the app itself (Dashboard sends you to sign in or Activate when needed).
  if (licenceRequired()) redirect("/dashboard");
  const registrationOpen = await isRegistrationOpen();
  return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="auth-brand"><span className="brand-mark">IM</span><span>Invoice Management</span></div>
        <h1>Less paperwork.<br />More business.</h1>
        <p className="muted">
          Create professional invoices and packing lists in one organised workspace. Save your buyers and products, track payments, and download ready-to-share PDFs.
        </p>
        <div className="grid">
          {registrationOpen ? (
            <>
              <Link className="button" href="/register">
                Create your workspace
              </Link>
              <Link href="/login">Sign in</Link>
            </>
          ) : (
            <Link className="button" href="/login">
              Sign in
            </Link>
          )}
        </div>
      </section>
    </main>
  );
}
