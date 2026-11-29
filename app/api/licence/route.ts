import { activateLicence, licenceRequired } from "@/lib/licence/licence";
import { seeOther, withFlash } from "@/lib/http/form";

/** Offline edition: saves a licence key after checking it against this computer. */
export async function POST(request: Request) {
  if (!licenceRequired()) return seeOther("/dashboard");
  const form = await request.formData();
  const key = String(form.get("key") ?? "");
  // The form is on the Activate screen and in Settings > Licence; go back to whichever was used.
  const fromSettings = form.get("returnTo") === "settings";
  const back = fromSettings ? "/settings?tab=licence" : "/licence";
  try {
    const payload = activateLicence(key);
    return seeOther(withFlash(fromSettings ? back : "/dashboard", "notice", `Licence activated. Licensed to ${payload.company}.`));
  } catch (error) {
    return seeOther(withFlash(back, "error", error instanceof Error ? error.message : "The licence key could not be checked."));
  }
}
