import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Download, FilePlus2, FileText, Search, Send, Trash2 } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { draftIssueRequirements, draftLifecycleLabel } from "@/lib/invoices/lifecycle";
import { getCurrentUser } from "@/lib/auth/session";
import { daysOverdue, getInvoiceIssueOptions, listInvoices } from "@/lib/invoices/invoice-service";
import { getTenantContextForUser } from "@/lib/organisations/membership";
import { hasPermission } from "@/lib/permissions/roles";
import { renderInvoiceNumber, resetKeyForRule } from "@/lib/settings/number-series";
import { formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Invoices" };

type StatusTab = { id: string; label: string; status?: string; type?: string };

const statusTabs: StatusTab[] = [
  { id: "all", label: "All" },
  { id: "draft", label: "Drafts", status: "draft" },
  { id: "issued", label: "Issued", status: "issued" },
  { id: "overdue", label: "Overdue", status: "overdue" },
  { id: "partially_paid", label: "Part paid", status: "partially_paid" },
  { id: "paid", label: "Paid", status: "paid" },
  { id: "proforma", label: "Proforma", type: "proforma" },
  { id: "cancelled", label: "Cancelled", status: "cancelled" }
];

/** Keeps the search, currency and dates; replaces the status and document type. */
function statusTabHref(tab: StatusTab, filters: Record<string, string | undefined> | undefined) {
  const query = new URLSearchParams();
  for (const key of ["q", "currency", "dateFrom", "dateTo"]) {
    const value = filters?.[key];
    if (value) query.set(key, value);
  }
  if (tab.status) query.set("status", tab.status);
  if (tab.type) query.set("type", tab.type);
  return query.size ? `/invoices?${query.toString()}` : "/invoices";
}

export default async function InvoicesPage({
  searchParams
}: {
  searchParams?: Promise<{ q?: string; status?: string; type?: string; currency?: string; dateFrom?: string; dateTo?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const context = await getTenantContextForUser(user.id);
  if (!context) redirect("/login?error=" + encodeURIComponent("Your account has no active organisation."));
  const filters = await searchParams;
  // Quick status tabs; the filter form below still allows any combination.
  const activeStatusTab =
    statusTabs.find((tab) => (tab.status ?? "") === (filters?.status ?? "") && (tab.type ?? "") === (filters?.type ?? ""))?.id ?? null;
  const invoices = await listInvoices(context, filters);
  const mayCreate = hasPermission(context.role, "invoices:create");
  const issueOptions = hasPermission(context.role, "invoices:issue")
    ? await getInvoiceIssueOptions(context)
    : { series: [], organisation: { financialYearStart: 4 } };
  const query = new URLSearchParams();
  Object.entries(filters || {}).forEach(([key, value]) => {
    if (value) query.set(key, value);
  });
  const csvHref = `/api/reports/invoice-register${query.size ? `?${query.toString()}` : ""}`;

  return (
    <AppShell>
      <header className="page-header">
        <div>
          <p className="muted">Transactions</p>
          <h1>Invoices</h1>
        </div>
        <div className="toolbar">
          <a className="button subtle" href={csvHref}>
            <Download size={18} />
            Export CSV
          </a>
          {mayCreate ? (
            <Link className="button subtle" href="/invoices/new?type=proforma">
              <FileText size={18} />
              New proforma
            </Link>
          ) : null}
          {mayCreate ? (
            <Link className="button" href="/invoices/new">
              <FilePlus2 size={18} />
              New draft
            </Link>
          ) : null}
        </div>
      </header>
      <nav className="tabs" aria-label="Invoice status">
        {statusTabs.map((tab) => (
          <Link key={tab.id} href={statusTabHref(tab, filters)} aria-current={activeStatusTab === tab.id ? "page" : undefined}>
            {tab.label}
          </Link>
        ))}
      </nav>
      <section className="panel filter-panel">
        <form method="get">
          <div className="filter-row">
            <div className="field filter-search"><label htmlFor="q">Search</label><input id="q" name="q" placeholder="Invoice no. or buyer" defaultValue={filters?.q || ""} /></div>
            <div className="field">
              <label htmlFor="status">Status</label>
              <select id="status" name="status" defaultValue={filters?.status || ""}>
                <option value="">All</option>
                <option value="draft">Draft</option>
                <option value="issued">Issued</option>
                <option value="partially_paid">Partially paid</option>
                <option value="overdue">Overdue</option>
                <option value="paid">Paid</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="type">Document</label>
              <select id="type" name="type" defaultValue={filters?.type || ""}>
                <option value="">All</option>
                <option value="tax_invoice">Tax invoices</option>
                <option value="proforma">Proforma</option>
              </select>
            </div>
            <div className="field filter-currency"><label htmlFor="currency">Currency</label><input id="currency" name="currency" maxLength={3} placeholder="Any" defaultValue={filters?.currency || ""} /></div>
            <div className="field"><label htmlFor="dateFrom">From</label><input id="dateFrom" name="dateFrom" type="date" defaultValue={filters?.dateFrom || ""} /></div>
            <div className="field"><label htmlFor="dateTo">To</label><input id="dateTo" name="dateTo" type="date" defaultValue={filters?.dateTo || ""} /></div>
            <button className="button" type="submit">
              <Search size={18} />
              Filter
            </button>
          </div>
        </form>
      </section>

      <section className="panel top-space">
        <div className="section-title">
          <div>
            <p className="muted">Results</p>
            <h2>{invoices.length} invoices</h2>
          </div>
        </div>
        {invoices.length === 0 ? (
          <div className="empty-state">No invoices found. Create a draft or adjust the filters.</div>
        ) : (
          <div className="table-wrap">
            <table className="table register">
              <thead>
                <tr><th>Date</th><th>Number</th><th>Buyer</th><th>Status</th><th>Lifecycle</th><th className="num">Total</th><th className="num">Paid</th><th className="num">Balance</th><th>Action</th></tr>
              </thead>
              <tbody>
                {invoices.map((invoice) => {
                  const issueRequirements = draftIssueRequirements({
                    status: invoice.status,
                    companyId: invoice.companyId,
                    buyerId: invoice.buyerId,
                    itemCount: invoice.items.length,
                    grandTotal: invoice.grandTotal
                  });
                  const lifecycleLabel = draftLifecycleLabel({
                    status: invoice.status,
                    companyId: invoice.companyId,
                    buyerId: invoice.buyerId,
                    itemCount: invoice.items.length,
                    grandTotal: invoice.grandTotal
                  });
                  const isProforma = invoice.documentType === "proforma";
                  const canIssue = invoice.status === "draft"
                    && issueRequirements.length === 0
                    && (isProforma || issueOptions.series.length > 0);
                  const canDeleteEmptyDraft = mayCreate && invoice.status === "draft" && invoice.items.length === 0;

                  return (
                    <tr key={invoice.id}>
                      <td><Link href={`/invoices/${invoice.id}`}>{invoice.invoiceDate.toISOString().slice(0, 10)}</Link></td>
                      <td>
                        {invoice.invoiceNumber || "-"}
                        {isProforma ? <span className="badge neutral doc-type">Proforma</span> : null}
                      </td>
                      <td>{invoice.buyer?.displayName || "-"}</td>
                      <td>
                        <span className={`status-badge ${invoice.status}`}>{invoice.status.replace("_", " ")}</span>
                        {daysOverdue(invoice) > 0 ? <span className="status-badge overdue">{daysOverdue(invoice)}d overdue</span> : null}
                      </td>
                      <td><span className={lifecycleLabel === "Ready to issue" ? "badge" : "badge neutral"}>{lifecycleLabel}</span></td>
                      <td className="num strong">{formatMoney(invoice.currency, invoice.grandTotal)}</td>
                      <td className="num">{formatMoney(invoice.currency, invoice.paidTotal)}</td>
                      <td className="num">{formatMoney(invoice.currency, invoice.balanceDue)}</td>
                      <td>
                        {canIssue ? (
                          <form className="inline-action" action="/api/invoices/issue" method="post">
                            <input type="hidden" name="invoiceId" value={invoice.id} />
                            <input type="hidden" name="expectedVersion" value={invoice.version} />
                            {isProforma ? null : (
                              <select aria-label="Number series" name="seriesId" defaultValue={issueOptions.series[0]?.id} required>
                                {issueOptions.series.map((series) => (
                                  <option key={series.id} value={series.id}>
                                    {previewInvoiceNumber(series, invoice.invoiceDate, issueOptions.organisation.financialYearStart)}
                                  </option>
                                ))}
                              </select>
                            )}
                            <button className="button" type="submit">
                              <Send size={16} />
                              Issue
                            </button>
                          </form>
                        ) : (
                          <div className="inline-action">
                            <Link className="button subtle" href={`/invoices/${invoice.id}`}>Open</Link>
                            {canDeleteEmptyDraft ? (
                              <form action="/api/invoices/delete" method="post">
                                <input type="hidden" name="invoiceId" value={invoice.id} />
                                <button className="button danger" type="submit">
                                  <Trash2 size={16} />
                                  Delete
                                </button>
                              </form>
                            ) : null}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </AppShell>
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
  invoiceDate: Date,
  financialYearStartMonth: number
) {
  const resetKey = resetKeyForRule(series.resetRule, invoiceDate, financialYearStartMonth);
  const sequence = resetKey !== null && series.lastResetKey !== resetKey
    ? series.startingNumber
    : series.nextSequence;

  return renderInvoiceNumber({
    pattern: series.pattern,
    prefix: series.prefix,
    sequence,
    date: invoiceDate,
    financialYearStartMonth
  });
}
