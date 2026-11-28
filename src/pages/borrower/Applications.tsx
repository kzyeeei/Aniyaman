import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Badge, Button, Card, CopyButton, EmptyState, ErrorState, Field, FilterChips, PageHeader, PageLoader, Select, TextInput, FilterBar } from '../../components/ui';
import { buttonClass } from '../../components/ui-utils';
import ApplicationTimeline from '../../components/ApplicationTimeline';
import { useAuth } from '../../context/AuthContext';
import { useQuery } from '../../hooks/useQuery';
import { STORAGE_BUCKETS, openStoredFile, supabase } from '../../lib/supabase';
import {
  APPLICATION_STATUS_LABELS,
  APPLICATION_STATUS_TONE,
  DOCUMENT_LABELS,
  LIVELIHOOD_LABELS,
  type ApplicationDocument,
  type ApplicationStatus,
} from '../../types/domain';
import { formatDate } from '../../utils/dates';
import { getErrorMessage, unwrap } from '../../utils/errors';
import { calcInstallment } from '../../utils/amortization';
import { formatPHP } from '../../utils/money';

type StatusFilter = 'all' | ApplicationStatus;
type SortOrder = 'newest' | 'oldest' | 'amount';

const STATUSES: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'All statuses' },
  { value: 'draft', label: 'Draft' },
  { value: 'submitted', label: 'Submitted' },
  { value: 'under_review', label: 'Under review' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'cancelled', label: 'Cancelled' },
];

export default function Applications() {
  const { user } = useAuth();
  const uid = user?.id;
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [sort, setSort] = useState<SortOrder>('newest');
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [documentError, setDocumentError] = useState<string | null>(null);
  const { data, loading, error, reload } = useQuery(async () => {
    if (!uid) return { apps: [], products: [], documents: [], loans: [] };
    const [appsResult, productsResult, loansResult] = await Promise.all([
      supabase.from('loan_applications').select('*').eq('borrower_id', uid).order('created_at', { ascending: false }),
      supabase.from('loan_products').select('*'),
      supabase.from('loans').select('id, loan_no, application_id').eq('borrower_id', uid),
    ]);
    const apps = unwrap(appsResult);
    const products = unwrap(productsResult);
    const documents = apps.length
      ? unwrap(
          await supabase
            .from('application_documents')
            .select('*')
            .in('application_id', apps.map((application) => application.id))
            .order('uploaded_at', { ascending: false }),
        )
      : [];
    return { apps, products, documents, loans: unwrap(loansResult) };
  }, [uid]);
  const apps = data?.apps ?? [];
  const productById = new Map((data?.products ?? []).map((product) => [product.id, product]));
  const loanByApplication = new Map((data?.loans ?? []).map((loan) => [loan.application_id, loan]));
  const documentsByApplication = new Map<string, ApplicationDocument[]>();
  (data?.documents ?? []).forEach((document) => {
    const items = documentsByApplication.get(document.application_id) ?? [];
    items.push(document);
    documentsByApplication.set(document.application_id, items);
  });
  const visible = (() => {
    const term = search.trim().toLowerCase();
    return apps
      .filter((application) => {
        const product = productById.get(application.product_id);
        const matchesSearch =
          !term ||
          `${application.application_no} ${application.purpose} ${product?.name ?? ''}`.toLowerCase().includes(term);
        return matchesSearch && (status === 'all' || application.status === status);
      })
      .sort((a, b) => {
        if (sort === 'amount') return b.requested_amount - a.requested_amount;
        const order = a.created_at.localeCompare(b.created_at);
        return sort === 'newest' ? -order : order;
      });
  })();

  async function viewDocument(document: ApplicationDocument) {
    setOpeningId(document.id);
    setDocumentError(null);
    try {
      await openStoredFile(STORAGE_BUCKETS.applicationDocuments, document.storage_path);
    } catch (err) {
      setDocumentError(getErrorMessage(err));
    } finally {
      setOpeningId(null);
    }
  }

  if (loading) return <PageLoader />;
  if (error && !data) return <ErrorState title="Your applications could not be loaded" message={error} onRetry={reload} />;

  return (
    <div>
      <PageHeader
        title="Loan applications"
        subtitle="Track each application and its supporting documents from draft to decision."
        actions={<Link to="/app/products" className={buttonClass('primary')}>New application</Link>}
      />
      {documentError && <Alert tone="error" className="mb-4">{documentError}</Alert>}
      {apps.length === 0 ? (
        <EmptyState title="You have not applied yet" action={<Link to="/app/products" className={buttonClass('primary')}>Browse loan products</Link>}>
          Start an application and save it as a draft while you gather your documents.
        </EmptyState>
      ) : (
        <>
          <div className="mb-3">
            <FilterChips
              label="Application quick filters"
              value={status}
              options={STATUSES}
              onChange={(next) => setStatus(next)}
            />
          </div>
          <FilterBar className="mb-5">
              <Field label="Search applications" htmlFor="application-search">
                <TextInput id="application-search" type="search" placeholder="Application number, product or purpose" value={search} onChange={(event) => setSearch(event.target.value)} />
              </Field>
              <Field label="Status" htmlFor="application-filter">
                <Select id="application-filter" value={status} onChange={(event) => setStatus(event.target.value as StatusFilter)}>
                  {STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </Select>
              </Field>
              <Field label="Sort by" htmlFor="application-sort">
                <Select id="application-sort" value={sort} onChange={(event) => setSort(event.target.value as SortOrder)}>
                  <option value="newest">Most recent</option>
                  <option value="oldest">Oldest</option>
                  <option value="amount">Highest amount</option>
                </Select>
              </Field>
          </FilterBar>
          {visible.length === 0 ? (
            <EmptyState title="No applications match these filters" action={<button type="button" className={buttonClass('secondary')} onClick={() => { setSearch(''); setStatus('all'); setSort('newest'); }}>Reset filters</button>}>
              Try another search or status.
            </EmptyState>
          ) : (
            <ul className="grid gap-4 lg:grid-cols-2">
              {visible.map((application) => {
                const product = productById.get(application.product_id);
                const documents = documentsByApplication.get(application.id) ?? [];
                const requiredDocuments = product?.required_documents ?? [];
                const missingDocuments = requiredDocuments.filter(
                  (required) => !documents.some((document) => document.document_type === required),
                );
                return (
                  <li key={application.id}>
                    <Card className="h-full min-w-0">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex min-w-0 flex-wrap items-center gap-1">
                            <Link to={`/app/applications/${application.id}`} className="inline-flex min-h-11 items-center break-all font-semibold text-forest hover:underline">
                              {application.application_no}
                            </Link>
                            <CopyButton value={application.application_no} label="application ID" />
                          </div>
                          <p className="mt-1 break-words text-sm text-ink-muted">{product?.name ?? 'Loan product'}</p>
                        </div>
                        <Badge tone={APPLICATION_STATUS_TONE[application.status]}>{APPLICATION_STATUS_LABELS[application.status]}</Badge>
                      </div>
                      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                        <div><dt className="text-xs text-ink-muted">Requested amount</dt><dd className="font-semibold tabular-nums">{formatPHP(application.requested_amount)}</dd></div>
                        <div><dt className="text-xs text-ink-muted">Term</dt><dd>{application.term_months} months</dd></div>
                        {product && <div className="col-span-2"><dt className="text-xs text-ink-muted">Estimated monthly installment</dt><dd className="font-semibold tabular-nums">{formatPHP(calcInstallment(application.requested_amount, product.annual_interest_rate, application.term_months))} <span className="text-xs font-normal text-ink-muted">at {product.annual_interest_rate}% per year</span></dd></div>}
                        <div><dt className="text-xs text-ink-muted">Submitted</dt><dd>{formatDate(application.submitted_at?.slice(0, 10))}</dd></div>
                        <div><dt className="text-xs text-ink-muted">Documents</dt><dd>{missingDocuments.length ? `${missingDocuments.length} required missing` : 'Complete'}</dd></div>
                      </dl>

                      <div className="mt-4 border-t border-line pt-3">
                        <h2 className="mb-3 text-sm font-semibold text-ink">Progress</h2>
                        <ApplicationTimeline application={application} />
                        {application.status === 'rejected' && (
                          <p className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">Reason: {application.rejection_reason ?? 'No reason was provided.'}</p>
                        )}
                        {loanByApplication.get(application.id) && (
                          <p className="mt-3 text-sm"><Link to={`/app/loans/${loanByApplication.get(application.id)!.id}`} className="font-semibold text-forest underline">View loan {loanByApplication.get(application.id)!.loan_no}</Link></p>
                        )}
                      </div>

                      <div className="mt-4 border-t border-line pt-3">
                        <h2 className="mb-2 text-sm font-semibold text-ink">Farm and cropping context</h2>
                        <dl className="grid grid-cols-2 gap-3 text-sm">
                          <div><dt className="text-xs text-ink-muted">Livelihood</dt><dd>{LIVELIHOOD_LABELS[application.livelihood]}</dd></div>
                          <div><dt className="text-xs text-ink-muted">Main commodity</dt><dd className="break-words">{application.main_commodity ?? '—'}</dd></div>
                          <div><dt className="text-xs text-ink-muted">Farm size</dt><dd>{application.farm_size_hectares != null ? `${application.farm_size_hectares} ha` : '—'}</dd></div>
                          <div><dt className="text-xs text-ink-muted">Years in operation</dt><dd>{application.years_in_operation ?? '—'}</dd></div>
                          {application.business_or_farm_name && <div className="col-span-2"><dt className="text-xs text-ink-muted">Farm or business</dt><dd className="break-words">{application.business_or_farm_name}</dd></div>}
                        </dl>
                      </div>

                      <div className="mt-4 border-t border-line pt-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h2 className="text-sm font-semibold text-ink">Required documents</h2>
                          <Badge tone={missingDocuments.length ? 'amber' : 'green'}>
                            {missingDocuments.length ? 'Incomplete' : 'Complete'}
                          </Badge>
                        </div>
                        {requiredDocuments.length === 0 ? (
                          <p className="mt-2 text-sm text-ink-muted">No required documents for this product.</p>
                        ) : (
                          <ul className="mt-2 flex flex-wrap gap-2">
                            {requiredDocuments.map((required) => {
                              const uploaded = documents.some((document) => document.document_type === required);
                              return (
                                <li key={required}>
                                  <Badge tone={uploaded ? 'green' : 'amber'}>
                                    {DOCUMENT_LABELS[required]} · {uploaded ? 'uploaded' : 'missing'}
                                  </Badge>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                        {documents.length > 0 && (
                          <ul className="mt-3 space-y-2">
                            {documents.map((document) => (
                              <li key={document.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2">
                                <div className="min-w-0">
                                  <p className="text-xs font-medium text-ink">{DOCUMENT_LABELS[document.document_type]}</p>
                                  <p className="break-all text-xs text-ink-muted">{document.file_name}</p>
                                </div>
                                <Button variant="secondary" loading={openingId === document.id} disabled={openingId !== null} onClick={() => void viewDocument(document)}>
                                  View
                                </Button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <div className="mt-4">
                        <Link to={`/app/applications/${application.id}`} className={buttonClass('secondary')}>View application</Link>
                      </div>
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
