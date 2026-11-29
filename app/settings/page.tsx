import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { getCurrentUser } from "@/lib/auth/session";
import { getTenantContextForUser } from "@/lib/organisations/membership";
import { getSettingsWorkspace } from "@/lib/settings/settings-service";
import { listResetBackups } from "@/lib/admin/purge-service";
import { getTwoFactorStatus } from "@/lib/auth/two-factor-service";
import { hasPermission } from "@/lib/permissions/roles";
import { getLicenceStatus } from "@/lib/licence/licence";
import { renderInvoiceNumber, resetKeyForRule } from "@/lib/settings/number-series";
import { PasswordInput } from "@/components/password-input";

export const metadata: Metadata = { title: "Settings" };

const settingsTabs = [
  { id: "general", label: "General" },
  { id: "invoice-numbering", label: "Invoice numbering" },
  { id: "credit-note-numbering", label: "Credit note numbering" },
  { id: "locked-periods", label: "Locked periods" },
  { id: "licence", label: "Licence" },
  { id: "danger-zone", label: "Danger zone" }
] as const;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

type SettingsTabId = (typeof settingsTabs)[number]["id"];

export default async function SettingsPage({
  searchParams
}: {
  searchParams?: Promise<Record<string, string | undefined>>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const context = await getTenantContextForUser(user.id);
  if (!context) redirect("/login?error=" + encodeURIComponent("Your account has no active organisation."));

  const query = (await searchParams) ?? {};
  // The danger zone (reset data) is for the owner only.
  const isOwner = hasPermission(context.role, "data:purge");
  // Offline edition only: the Licence tab shows the licence and takes a new or renewed key.
  const licence = getLicenceStatus();
  const canManageLicence = hasPermission(context.role, "organisation:update");
  const visibleTabs = settingsTabs.filter((tab) => (tab.id !== "danger-zone" || isOwner) && (tab.id !== "licence" || licence.required));
  const activeTab = visibleTabs.some((tab) => tab.id === query.tab) ? (query.tab as SettingsTabId) : "general";
  const twoFactorOn = isOwner && activeTab === "danger-zone" ? (await getTwoFactorStatus(user.id)).enabled : false;
  const backups = isOwner && activeTab === "danger-zone" ? await listResetBackups(context) : [];
  const { organisation, settings, companies, bankAccounts, lockedPeriods, series, creditNoteSeries } =
    await getSettingsWorkspace(context);
  const previewDate = new Date();

  return (
    <AppShell>
      <header className="page-header">
        <div>
          <p className="muted">Organisation</p>
          <h1>Settings</h1>
        </div>
      </header>
      <nav className="tabs" aria-label="Settings sections">
        {visibleTabs.map((tab) => (
          <Link key={tab.id} href={`/settings?tab=${tab.id}`} aria-current={activeTab === tab.id ? "page" : undefined}>
            {tab.label}
          </Link>
        ))}
      </nav>

      {activeTab === "general" ? (
        <div className="grid two-column">
          <div className="stack">
              <section className="panel">
                <div className="section-title">
                  <div>
                    <p className="muted">Profile</p>
                    <h2>Organisation details</h2>
                  </div>
                </div>
                <form className="form" action="/api/settings" method="post">
                  <input type="hidden" name="section" value="organisation" />
                  <div className="field"><label htmlFor="orgName">Organisation name</label><input id="orgName" name="name" defaultValue={organisation.name} required maxLength={180} /></div>
                  <div className="form-grid">
                    <div className="field"><label htmlFor="orgLocale">Locale</label><input id="orgLocale" name="locale" defaultValue={organisation.locale} required placeholder="en-IN" /></div>
                    <div className="field"><label htmlFor="orgCurrency">Currency</label><input id="orgCurrency" name="defaultCurrency" defaultValue={organisation.defaultCurrency} required maxLength={3} placeholder="INR" /></div>
                  </div>
                  <div className="form-grid">
                    <div className="field"><label htmlFor="orgTimeZone">Time zone</label><input id="orgTimeZone" name="timeZone" defaultValue={organisation.timeZone} required placeholder="Asia/Kolkata" /></div>
                    <div className="field">
                      <label htmlFor="orgFyStart">Financial year starts</label>
                      <select id="orgFyStart" name="financialYearStart" defaultValue={String(organisation.financialYearStart)}>
                        {MONTHS.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}
                      </select>
                    </div>
                  </div>
                  <p className="muted">The financial year start is locked once any invoice or credit note has a number.</p>
                  <button className="button" type="submit">Save organisation</button>
                </form>
              </section>
          </div>
          <aside className="grid">
              <section className="panel">
                <div className="section-title">
                  <div>
                    <p className="muted">Preferences</p>
                    <h2>Invoice defaults</h2>
                  </div>
                </div>
                <form className="form" action="/api/settings" method="post">
                  <div className="field">
                    <label htmlFor="defaultInvoiceTitle">Default invoice title</label>
                    <input id="defaultInvoiceTitle" name="defaultInvoiceTitle" defaultValue={settings?.defaultInvoiceTitle || "Tax Invoice"} required />
                  </div>
                  <div className="field">
                    <label htmlFor="defaultCompanyId">Default company</label>
                    <select id="defaultCompanyId" name="defaultCompanyId" defaultValue={settings?.defaultCompanyId || ""}>
                      <option value="">None</option>
                      {companies.map((company) => (
                        <option key={company.id} value={company.id}>{company.legalName}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="defaultBankAccountId">Default bank account</label>
                    <select id="defaultBankAccountId" name="defaultBankAccountId" defaultValue={settings?.defaultBankAccountId || ""}>
                      <option value="">None</option>
                      {bankAccounts.map((account) => (
                        <option key={account.id} value={account.id}>{account.bankName} - {account.accountNumberLast4}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-grid">
                    <div className="field">
                      <label htmlFor="defaultTaxMode">Tax mode</label>
                      <select id="defaultTaxMode" name="defaultTaxMode" defaultValue={settings?.defaultTaxMode || "automatic"}>
                        <option value="automatic">Automatic</option>
                        <option value="igst">IGST</option>
                        <option value="cgst_sgst">CGST + SGST</option>
                        <option value="zero_rated_export">Zero-rated export</option>
                        <option value="no_tax">No tax</option>
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="roundingPolicy">Rounding</label>
                      <select id="roundingPolicy" name="roundingPolicy" defaultValue={settings?.roundingPolicy || "nearest_rupee"}>
                        <option value="nearest_rupee">Nearest rupee</option>
                        <option value="two_decimals">Two decimals</option>
                        <option value="none">None</option>
                      </select>
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor="defaultDeclaration">Default declaration</label>
                    <textarea id="defaultDeclaration" name="defaultDeclaration" defaultValue={settings?.defaultDeclaration || ""} />
                  </div>
                  <div className="field">
                    <label htmlFor="paymentTerms">Payment terms</label>
                    <textarea id="paymentTerms" name="paymentTerms" defaultValue={settings?.paymentTerms || ""} />
                  </div>
                  <div className="field">
                    <label htmlFor="deliveryTerms">Delivery terms</label>
                    <textarea id="deliveryTerms" name="deliveryTerms" defaultValue={settings?.deliveryTerms || ""} />
                  </div>
                  <div className="field">
                    <label htmlFor="defaultNotes">Default notes</label>
                    <textarea id="defaultNotes" name="defaultNotes" defaultValue={settings?.defaultNotes || ""} />
                  </div>
                  <div className="field">
                    <label htmlFor="pdfFooter">PDF footer</label>
                    <textarea id="pdfFooter" name="pdfFooter" defaultValue={settings?.pdfFooter || ""} />
                  </div>
                  <label className="checkbox"><input type="checkbox" name="showPageNumbers" value="true" defaultChecked={settings?.showPageNumbers ?? true} /> Show page numbers</label>
                  <label className="checkbox"><input type="checkbox" name="draftAutosave" value="true" defaultChecked={settings?.draftAutosave ?? true} /> Draft autosave</label>
                  <label className="checkbox"><input type="checkbox" name="numberOnIssue" value="true" defaultChecked={settings?.numberOnIssue ?? true} /> Number on issue</label>
                  <label className="checkbox"><input type="checkbox" name="allowManualNumberOverride" value="true" defaultChecked={settings?.allowManualNumberOverride ?? false} /> Allow manual number override</label>
                  <label className="checkbox"><input type="checkbox" name="allowManualDateOverride" value="true" defaultChecked={settings?.allowManualDateOverride ?? false} /> Allow manual date override</label>
                  <button className="button" type="submit">Save settings</button>
                </form>
              </section>
          </aside>
        </div>
      ) : null}

      {activeTab === "invoice-numbering" ? (
        <div className="grid two-column">
          <div className="stack">
              <section className="panel">
                <div className="section-title">
                  <div>
                    <p className="muted">Numbering</p>
                    <h2>Invoice number series</h2>
                  </div>
                </div>
                {series.length === 0 ? (
                  <div className="empty-state">No number series yet.</div>
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr><th>Name</th><th>Pattern</th><th>Next</th><th>Preview</th><th>Actions</th></tr>
                      </thead>
                      <tbody>
                        {series.map((item) => {
                          const nextNumber = previewInvoiceNumber(item, previewDate, organisation.financialYearStart);

                          return (
                            <tr key={item.id}>
                              <td>
                                <strong>{item.name}</strong>
                                {item.isDefault ? <span className="badge">Default</span> : null}
                                <span className={item.isActive ? "badge" : "badge neutral"}>{item.isActive ? "Active" : "Inactive"}</span>
                                <p className="muted">{item.company?.legalName || "All companies"}</p>
                              </td>
                              <td>{item.pattern}</td>
                              <td>{item.isActive ? nextNumber.sequence : "-"}</td>
                              <td>{item.isActive ? nextNumber.number : "-"}</td>
                              <td>
                                <SeriesActions endpoint="/api/settings/number-series" series={item} />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
          </div>
          <aside className="grid">
              <section className="panel">
                <div className="section-title">
                  <div>
                    <p className="muted">Numbering</p>
                    <h2>Add number series</h2>
                  </div>
                </div>
                <form className="form" action="/api/settings/number-series" method="post">
                  <div className="field"><label htmlFor="seriesName">Name</label><input id="seriesName" name="name" required /></div>
                  <div className="field"><label htmlFor="pattern">Pattern</label><input id="pattern" name="pattern" defaultValue="INV/{FY}/{SEQ:4}" required /></div>
                  <div className="field"><label htmlFor="prefix">Prefix</label><input id="prefix" name="prefix" placeholder="INV" /></div>
                  <div className="field">
                    <label htmlFor="companyId">Company scope</label>
                    <select id="companyId" name="companyId" defaultValue="">
                      <option value="">All companies</option>
                      {companies.map((company) => (
                        <option key={company.id} value={company.id}>{company.legalName}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-grid">
                    <div className="field"><label htmlFor="padding">Padding</label><input id="padding" name="padding" type="number" min="1" max="12" defaultValue="4" /></div>
                    <div className="field"><label htmlFor="startingNumber">Starting number</label><input id="startingNumber" name="startingNumber" type="number" min="1" defaultValue="1" /></div>
                  </div>
                  <div className="field">
                    <label htmlFor="resetRule">Reset rule</label>
                    <select id="resetRule" name="resetRule" defaultValue="financial_year">
                      <option value="financial_year">Financial year</option>
                      <option value="calendar_year">Calendar year</option>
                      <option value="never">Never</option>
                    </select>
                  </div>
                  <label className="checkbox"><input type="checkbox" name="isDefault" value="true" /> Default series</label>
                  <button className="button" type="submit">Save series</button>
                </form>
              </section>
          </aside>
        </div>
      ) : null}

      {activeTab === "credit-note-numbering" ? (
        <div className="grid two-column">
          <div className="stack">
              <section className="panel">
                <div className="section-title">
                  <div>
                    <p className="muted">Corrections</p>
                    <h2>Credit note number series</h2>
                  </div>
                </div>
                {creditNoteSeries.length === 0 ? (
                  <div className="empty-state">No credit note number series yet.</div>
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr><th>Name</th><th>Pattern</th><th>Next</th><th>Preview</th><th>Scope</th><th>Actions</th></tr>
                      </thead>
                      <tbody>
                        {creditNoteSeries.map((item) => {
                          const nextNumber = previewInvoiceNumber(item, previewDate, organisation.financialYearStart);

                          return (
                            <tr key={item.id}>
                              <td>
                                <strong>{item.name}</strong>
                                {item.isDefault ? <span className="badge">Default</span> : null}
                                <span className={item.isActive ? "badge" : "badge neutral"}>{item.isActive ? "Active" : "Inactive"}</span>
                              </td>
                              <td>{item.pattern}</td>
                              <td>{item.isActive ? nextNumber.sequence : "-"}</td>
                              <td>{item.isActive ? nextNumber.number : "-"}</td>
                              <td>{item.company?.legalName || "All companies"}</td>
                              <td><SeriesActions endpoint="/api/settings/credit-note-series" series={item} /></td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
          </div>
          <aside className="grid">
              <section className="panel">
                <div className="section-title">
                  <div>
                    <p className="muted">Corrections</p>
                    <h2>Add credit note series</h2>
                  </div>
                </div>
                <form className="form" action="/api/settings/credit-note-series" method="post">
                  <div className="field"><label htmlFor="creditSeriesName">Name</label><input id="creditSeriesName" name="name" required /></div>
                  <div className="field"><label htmlFor="creditPattern">Pattern</label><input id="creditPattern" name="pattern" defaultValue="CN/{FY}/{SEQ:4}" required /></div>
                  <div className="field"><label htmlFor="creditPrefix">Prefix</label><input id="creditPrefix" name="prefix" placeholder="CN" /></div>
                  <div className="field">
                    <label htmlFor="creditCompanyId">Company scope</label>
                    <select id="creditCompanyId" name="companyId" defaultValue="">
                      <option value="">All companies</option>
                      {companies.map((company) => (
                        <option key={company.id} value={company.id}>{company.legalName}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-grid">
                    <div className="field"><label htmlFor="creditPadding">Padding</label><input id="creditPadding" name="padding" type="number" min="1" max="12" defaultValue="4" /></div>
                    <div className="field"><label htmlFor="creditStartingNumber">Starting number</label><input id="creditStartingNumber" name="startingNumber" type="number" min="1" defaultValue="1" /></div>
                  </div>
                  <div className="field">
                    <label htmlFor="creditResetRule">Reset rule</label>
                    <select id="creditResetRule" name="resetRule" defaultValue="financial_year">
                      <option value="financial_year">Financial year</option>
                      <option value="calendar_year">Calendar year</option>
                      <option value="never">Never</option>
                    </select>
                  </div>
                  <label className="checkbox"><input type="checkbox" name="isDefault" value="true" /> Default credit note series</label>
                  <button className="button" type="submit">Save credit series</button>
                </form>
              </section>
          </aside>
        </div>
      ) : null}

      {activeTab === "locked-periods" ? (
        <div className="grid two-column">
          <div className="stack">
              <section className="panel">
                <div className="section-title">
                  <div>
                    <p className="muted">Controls</p>
                    <h2>Locked periods</h2>
                  </div>
                </div>
                {lockedPeriods.length === 0 ? (
                  <div className="empty-state">No locked periods.</div>
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr><th>Name</th><th>Range</th><th>Status</th><th>Reason</th><th>Actions</th></tr>
                      </thead>
                      <tbody>
                        {lockedPeriods.map((period) => (
                          <tr key={period.id}>
                            <td>{period.name}</td>
                            <td>
                              {period.startsOn.toISOString().slice(0, 10)} to {period.endsOn.toISOString().slice(0, 10)}
                            </td>
                            <td><span className={period.isActive ? "badge" : "badge neutral"}>{period.isActive ? "Active" : "Inactive"}</span></td>
                            <td>{period.reason}</td>
                            <td>
                              <form action="/api/settings/locked-periods" method="post">
                                <input type="hidden" name="lockedPeriodId" value={period.id} />
                                <input type="hidden" name="action" value={period.isActive ? "deactivate" : "reactivate"} />
                                <button className="button subtle" type="submit">{period.isActive ? "Unlock" : "Lock again"}</button>
                              </form>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
          </div>
          <aside className="grid">
              <section className="panel">
                <div className="section-title">
                  <div>
                    <p className="muted">Close period</p>
                    <h2>Add locked period</h2>
                  </div>
                </div>
                <form className="form" action="/api/settings/locked-periods" method="post">
                  <div className="field"><label htmlFor="periodName">Name</label><input id="periodName" name="name" required /></div>
                  <div className="form-grid">
                    <div className="field"><label htmlFor="startsOn">Starts on</label><input id="startsOn" name="startsOn" type="date" required /></div>
                    <div className="field"><label htmlFor="endsOn">Ends on</label><input id="endsOn" name="endsOn" type="date" required /></div>
                  </div>
                  <div className="field"><label htmlFor="reason">Reason</label><textarea id="reason" name="reason" required /></div>
                  <button className="button" type="submit">Lock period</button>
                </form>
              </section>
          </aside>
        </div>
      ) : null}
      {activeTab === "licence" && licence.required ? (
        <div className="grid two-column">
          <section className="panel">
            <div className="section-title">
              <div>
                <p className="muted">Offline edition</p>
                <h2>Licence</h2>
              </div>
            </div>
            {licence.reason ? <p className={licence.state === "expired" ? "notice error" : "notice"}>{licence.reason}</p> : null}
            {licence.payload ? (
              <dl className="licence-details">
                <div><dt>Status</dt><dd>{licence.state === "active" ? "Active" : licence.state === "expired" ? "Expired (read-only)" : "Not valid"}</dd></div>
                <div><dt>Licensed to</dt><dd>{licence.payload.company}</dd></div>
                <div><dt>Phone</dt><dd>{licence.payload.phone}</dd></div>
                {licence.payload.email ? <div><dt>Email</dt><dd>{licence.payload.email}</dd></div> : null}
                <div><dt>Licence no.</dt><dd>{licence.payload.no}</dd></div>
                <div><dt>Valid until</dt><dd>{licence.payload.expires ?? "Lifetime"}{licence.daysLeft !== null && licence.state === "active" ? ` (${licence.daysLeft} days left)` : ""}</dd></div>
              </dl>
            ) : null}
            <div className="machine-id">
              <span className="muted">This computer&apos;s Machine ID</span>
              <code>{licence.machineId}</code>
              <small className="muted">Give this ID to your supplier when you need a new or renewed licence key.</small>
            </div>
          </section>
          <aside className="grid">
            <section className="panel">
              <div className="section-title">
                <div>
                  <p className="muted">New or renewed licence</p>
                  <h2>Enter licence key</h2>
                </div>
              </div>
              {canManageLicence ? (
                <form className="form" action="/api/licence" method="post">
                  <input type="hidden" name="returnTo" value="settings" />
                  <div className="field">
                    <label htmlFor="licenceKey">Licence key</label>
                    <textarea id="licenceKey" name="key" required rows={5} placeholder="IMLIC-…" spellCheck={false} autoComplete="off" />
                  </div>
                  <button className="button" type="submit">Activate licence key</button>
                </form>
              ) : (
                <p className="muted">Only the owner or an admin can enter a licence key.</p>
              )}
            </section>
          </aside>
        </div>
      ) : null}
      {activeTab === "danger-zone" && isOwner ? (
        <div className="grid two-column">
          <section className="panel danger-zone">
            <div className="section-title">
              <div>
                <p className="muted">Owner only</p>
                <h2>Reset data and start fresh</h2>
              </div>
            </div>
            <p>
              Erases <strong>every invoice, proforma, credit note, packing list and payment</strong>, and restarts every number
              series at its starting number, so the next invoice is number 1 again. Your companies, bank accounts, settings, users
              and the audit log are kept. A backup file of everything erased is saved first and listed on the right.
            </p>
            {!twoFactorOn ? (
              <p className="notice error">
                Turn on two-factor authentication under <Link href="/account?tab=two-factor">My account</Link> first. Resetting needs your
                password and a two-factor code.
              </p>
            ) : (
              <form className="form" action="/api/admin/reset" method="post">
                <div className="checkbox-list">
                  <label className="checkbox"><input type="checkbox" checked disabled readOnly /> Invoices, proformas, credit notes, packing lists and payments (always)</label>
                  <label className="checkbox"><input type="checkbox" name="products" value="yes" defaultChecked /> Also erase all products and their photos</label>
                  <label className="checkbox"><input type="checkbox" name="buyers" value="yes" /> Also erase all buyers and their addresses</label>
                </div>
                <div className="field">
                  <label htmlFor="confirmName">Type the business name to confirm: <strong>{organisation.name}</strong></label>
                  <input id="confirmName" name="confirmName" required autoComplete="off" />
                </div>
                <div className="form-grid">
                  <div className="field"><label htmlFor="resetPassword">Your password</label><PasswordInput id="resetPassword" name="password" required autoComplete="current-password" /></div>
                  <div className="field"><label htmlFor="resetCode">Authenticator code</label><input id="resetCode" name="code" required inputMode="numeric" autoComplete="one-time-code" maxLength={20} /></div>
                </div>
                <button className="button danger" type="submit">Erase data and reset numbering</button>
              </form>
            )}
          </section>
          <aside className="panel">
            <div className="section-title">
              <div>
                <p className="muted">Safety</p>
                <h2>Backups from earlier resets</h2>
              </div>
            </div>
            {backups.length === 0 ? (
              <div className="empty-state">No resets yet.</div>
            ) : (
              <div className="table-wrap">
                <table className="table compact">
                  <thead><tr><th>Date</th><th>By</th><th>Erased</th><th /></tr></thead>
                  <tbody>
                    {backups.map((backup) => (
                      <tr key={backup.id}>
                        <td>{backup.createdAt.toISOString().slice(0, 16).replace("T", " ")}</td>
                        <td>{backup.by}</td>
                        <td>{backup.counts.invoices ?? 0} invoices{backup.counts.products !== undefined ? `, ${backup.counts.products} products` : ""}</td>
                        <td>{backup.hasFile ? <a href={`/api/admin/backups/${backup.id}`}>Download</a> : "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="muted top-space">Keep the downloaded file somewhere safe. It holds the erased records as JSON.</p>
          </aside>
        </div>
      ) : null}
    </AppShell>
  );
}

function SeriesActions({
  endpoint,
  series
}: {
  endpoint: string;
  series: { id: string; isActive: boolean; isDefault: boolean };
}) {
  const action = (name: string, label: string) => (
    <form action={endpoint} method="post">
      <input type="hidden" name="seriesId" value={series.id} />
      <input type="hidden" name="action" value={name} />
      <button className="button subtle" type="submit">{label}</button>
    </form>
  );

  return (
    <div className="action-stack compact">
      {series.isActive && !series.isDefault ? action("make_default", "Make default") : null}
      {series.isActive ? action("deactivate", "Deactivate") : action("reactivate", "Reactivate")}
    </div>
  );
}

function previewInvoiceNumber(
  series: {
    pattern: string;
    prefix: string | null;
    nextSequence: number;
    startingNumber: number;
    resetRule: "never" | "calendar_year" | "financial_year";
    lastResetKey: string | null;
  },
  date: Date,
  financialYearStartMonth: number
) {
  const resetKey = resetKeyForRule(series.resetRule, date, financialYearStartMonth);
  const sequence = resetKey !== null && series.lastResetKey !== resetKey
    ? series.startingNumber
    : series.nextSequence;

  return {
    sequence,
    number: renderInvoiceNumber({
      pattern: series.pattern,
      prefix: series.prefix,
      sequence,
      date,
      financialYearStartMonth
    })
  };
}
