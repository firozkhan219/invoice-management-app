import { activateLicence, licenceRequired } from "@/lib/licence/licence";
import { seeOther, withFlash } from "@/lib/http/form";

/** Offline edition: saves a licence key after checking it against this computer. */
export async function POST(request: Request) {
  if (!licenceRequired()) return seeOther("/dashboard");
  const form = await request.formData();
  const key = String(form.get("key") ?? "");
  try {
    const payload = activateLicence(key);
    return seeOther(withFlash("/dashboard", "notice", `Activated. Licensed to ${payload.company}.`));
  } catch (error) {
    return seeOther(withFlash("/licence", "error", error instanceof Error ? error.message : "The licence key could not be checked."));
  }
}
