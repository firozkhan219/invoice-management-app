import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { registerUser } from "@/lib/auth/auth-service";
import { createSession } from "@/lib/auth/session";
import { activateLicence, licenceRequired, machineId, verifyLicenceKey } from "@/lib/licence/licence";
import { hashPassword } from "@/lib/security/passwords";

/**
 * Offline edition: the Activate screen also sets up the login, so a customer never ends up with a
 * licence but no way to sign in.
 * - No account yet: creates the owner account and a workspace named after the licensed company.
 * - Accounts exist: the licence key proves the licence holder, so the password of the given email is set.
 * Then the key is saved and the person is signed in (unless two-factor sign-in is on: then they sign in
 * normally with the new password and their code).
 */
export const activateWithLoginSchema = z
  .object({
    key: z.string().trim().min(1, "Enter your licence key.").max(4000),
    name: z.string().trim().max(160).optional(),
    email: z.string().trim().toLowerCase().email("Enter the email you will sign in with.").max(320),
    password: z.string().min(10, "The password must be at least 10 characters.").max(128),
    confirmPassword: z.string()
  })
  .refine((value) => value.password === value.confirmPassword, { message: "The two passwords do not match.", path: ["confirmPassword"] });

export class ActivationError extends Error {}

export type ActivationResult = { company: string; email: string; createdAccount: boolean; signedIn: boolean };

export async function activateWithLogin(input: z.infer<typeof activateWithLoginSchema>): Promise<ActivationResult> {
  if (!licenceRequired()) throw new ActivationError("This edition does not use licence keys.");
  // Check the key before touching any account; it is saved only after the login is ready.
  const check = verifyLicenceKey(input.key, machineId());
  if (!check.valid || !check.payload) throw new ActivationError(check.reason ?? "The licence is not valid.");
  const company = check.payload.company;

  if ((await prisma.user.count()) === 0) {
    // registerUser also signs the new owner in.
    await registerUser({ email: input.email, name: input.name || undefined, password: input.password, organisationName: company });
    activateLicence(input.key);
    return { company, email: input.email, createdAccount: true, signedIn: true };
  }

  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user) {
    throw new ActivationError("No account uses that email on this computer. Enter the email you sign in with.");
  }
  const membership = await prisma.organisationMember.findFirst({ where: { userId: user.id }, select: { organisationId: true } });
  const passwordHash = await hashPassword(input.password);
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { passwordHash } }),
    prisma.session.deleteMany({ where: { userId: user.id } }),
    prisma.auditLog.create({
      data: {
        organisationId: membership?.organisationId ?? null,
        actorUserId: user.id,
        action: "auth.password_set_on_licence_activation",
        entityType: "user",
        entityId: user.id,
        metadata: { licenceNo: check.payload.no }
      }
    })
  ]);
  activateLicence(input.key);

  if (user.totpEnabledAt) return { company, email: user.email, createdAccount: false, signedIn: false };
  await createSession(user.id);
  return { company, email: user.email, createdAccount: false, signedIn: true };
}
