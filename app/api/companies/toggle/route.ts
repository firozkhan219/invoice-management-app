import { setCompanyMasterActive } from "@/lib/companies/company-service";
import { handleTenantForm, parseForm } from "@/lib/http/form";
import { companyToggleSchema } from "@/lib/validation/companies";

export async function POST(request: Request) {
  return handleTenantForm(request, {
    errorPath: "/companies",
    handler: async ({ context, fields }) => {
      const input = parseForm(companyToggleSchema, fields);
      await setCompanyMasterActive(context, input);
      // Back to the tab the button was on.
      return input.kind === "bank_account" ? "/companies?tab=bank" : "/companies";
    }
  });
}
