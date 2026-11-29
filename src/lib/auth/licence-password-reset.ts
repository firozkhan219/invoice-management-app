import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { licenceKeyRejectionForReset } from "@/lib/licence/licence";
import { hashPassword } from "@/lib/security/passwords";

/**
 * Offline edition "Forgot password?": no email can be sent, so the licence key proves the person is the
 * licence holder. On success the password is replaced, that account's sign-ins are ended, and two-factor
 * sign-in is turned off when asked (lost phone).
 */
export const licencePasswordResetSchema = z
  .object({
    key: z.string().trim().min(1, "Enter your licence key.").max(4000),
    email: z.string().trim().toLowerCase().email("Enter the email you sign in with.").max(320),
    password: z.string().min(10, "The new password must be at least 10 characters.").max(128),
    confirmPassword: z.string(),
    turnOffTwoFactor: z.string().optional()
  })
  .refine((value) => value.password === value.confirmPassword, { message: "The two passwords do not match.", path: ["confirmPassword"] });

export class PasswordResetError extends Error {}

export async function resetPasswordWithLicence(input: z.infer<typeof licencePasswordResetSchema>) {
  const rejection = licenceKeyRejectionForReset(input.key);
  if (rejection) throw new PasswordResetError(rejection);

  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user) throw new PasswordResetError("No account uses that email on this computer.");

  const turnOffTwoFactor = input.turnOffTwoFactor === "on" && Boolean(user.totpEnabledAt);
  const membership = await prisma.organisationMember.findFirst({ where: { userId: user.id }, select: { organisationId: true } });
  const passwordHash = await hashPassword(input.password);

  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        ...(turnOffTwoFactor ? { totpSecret: Prisma.DbNull, totpEnabledAt: null, totpLastStep: null, totpRecoveryCodes: Prisma.DbNull } : {})
      }
    }),
    prisma.session.deleteMany({ where: { userId: user.id } }),
    prisma.auditLog.create({
      data: {
        organisationId: membership?.organisationId ?? null,
        actorUserId: user.id,
        action: "auth.password_reset_with_licence",
        entityType: "user",
        entityId: user.id,
        metadata: { twoFactorTurnedOff: turnOffTwoFactor }
      }
    })
  ]);

  return { email: user.email, twoFactorTurnedOff: turnOffTwoFactor };
}
