import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { AuthForm } from "@/components/auth-form";
import { isRegistrationOpen } from "@/lib/auth/auth-service";
import { redirect } from "next/navigation";
import { licenceRequired, needsActivation } from "@/lib/licence/licence";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams?: Promise<{ notice?: string }> }) {
  await connection();
  // Offline edition: activation comes first, and it also sets up the login.
  if (needsActivation()) redirect("/licence");
  const registrationOpen = await isRegistrationOpen();
  const query = (await searchParams) ?? {};
  // Offline edition: no email can be sent, so a forgotten password is reset with the licence key.
  const offline = licenceRequired();
  return <main className="auth-page"><section className="auth-card">
    <div className="auth-brand"><span className="brand-mark">IM</span><span>Invoice Management</span></div>
    <h1>Welcome back</h1><p className="muted">Your invoices and packing lists, together in one workspace.</p>
    {query.notice ? <p className="notice" role="status">{query.notice}</p> : null}
    <AuthForm mode="login" />
    {offline ? <p className="auth-switch"><Link href="/reset-password">Forgot password?</Link></p> : null}
    {registrationOpen && !offline ? <p className="auth-switch">New here? <Link href="/register">Create your workspace</Link></p> : null}
  </section></main>;
}
