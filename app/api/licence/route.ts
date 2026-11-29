import { activateLicence, licenceRequired } from "@/lib/licence/licence";
import { ActivationError, activateWithLogin, activateWithLoginSchema } from "@/lib/licence/activate-with-login";
import { seeOther, withFlash, zodMessage } from "@/lib/http/form";

/**
 * Offline edition: saves a licence key after checking it against this computer.
 * From the Activate screen the form also carries the login (email + password), which is created or set
 * and signed in; from Settings > Licence (renewal) only the key is sent.
 */
export async function POST(request: Request) {
  if (!licenceRequired()) return seeOther("/dashboard");
  const form = await request.formData();

  if (form.has("email")) {
    const parsed = activateWithLoginSchema.safeParse(Object.fromEntries(form));
    if (!parsed.success) return seeOther(withFlash("/licence", "error", zodMessage(parsed.error)));
    try {
      const result = await activateWithLogin(parsed.data);
      const message = `Licence activated for ${result.company}. ${result.createdAccount ? "Your owner account was created." : "Your password was set."}`;
      if (!result.signedIn) return seeOther(withFlash("/login", "notice", `${message} Sign in with ${result.email}, the new password and your two-factor code.`));
      return seeOther(withFlash("/dashboard", "notice", message));
    } catch (error) {
      if (!(error instanceof ActivationError)) console.error(error);
      const message = error instanceof Error ? error.message : "The licence could not be activated.";
      return seeOther(withFlash("/licence", "error", `${message} Nothing was changed.`));
    }
  }

  const key = String(form.get("key") ?? "");
  // The key-only form is in Settings > Licence and on the renewal screen; go back to whichever was used.
  const fromSettings = form.get("returnTo") === "settings";
  const back = fromSettings ? "/settings?tab=licence" : "/licence";
  try {
    const payload = activateLicence(key);
    return seeOther(withFlash(fromSettings ? back : "/dashboard", "notice", `Licence activated. Licensed to ${payload.company}.`));
  } catch (error) {
    return seeOther(withFlash(back, "error", error instanceof Error ? error.message : "The licence key could not be checked."));
  }
}
