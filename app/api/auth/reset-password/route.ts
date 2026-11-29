import { licenceRequired } from "@/lib/licence/licence";
import { licencePasswordResetSchema, PasswordResetError, resetPasswordWithLicence } from "@/lib/auth/licence-password-reset";
import { seeOther, withFlash, zodMessage } from "@/lib/http/form";

/** Offline edition only: set a new password after proving the licence key. */
export async function POST(request: Request) {
  if (!licenceRequired()) return new Response("Not found", { status: 404 });

  const parsed = licencePasswordResetSchema.safeParse(Object.fromEntries(await request.formData()));
  if (!parsed.success) return seeOther(withFlash("/reset-password", "error", zodMessage(parsed.error)));

  try {
    const result = await resetPasswordWithLicence(parsed.data);
    const extra = result.twoFactorTurnedOff ? " Two-factor sign-in was turned off." : "";
    return seeOther(withFlash("/login", "notice", `Password changed for ${result.email}. Sign in with the new password.${extra}`));
  } catch (error) {
    if (!(error instanceof PasswordResetError)) console.error(error);
    const message = error instanceof PasswordResetError ? error.message : "The password could not be changed. Please try again.";
    return seeOther(withFlash("/reset-password", "error", `${message} Nothing was changed.`));
  }
}
