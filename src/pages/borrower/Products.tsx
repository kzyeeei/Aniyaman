import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import RepaymentEstimator from '../../components/RepaymentEstimator';
import Icon from '../../components/Icon';
import { Badge, Card, Display, EmptyState, ErrorState, Field, PageHeader, PageLoader, Select, TextInput, FilterBar } from '../../components/ui';
import { buttonClass } from '../../components/ui-utils';
import { useQuery } from '../../hooks/useQuery';
import { supabase } from '../../lib/supabase';
import { DOCUMENT_LABELS, LOAN_TYPE_LABELS, type LoanType } from '../../types/domain';
import { formatTermRange, productTermOptions } from '../../utils/amortization';
import { unwrap } from '../../utils/errors';
import { formatPHP } from '../../utils/money';

export default function Products() {
  const [searchParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [loanType, setLoanType] = useState<'all' | LoanType>('all');
  const [sort, setSort] = useState<'name' | 'rate' | 'amount'>('name');
  const [estimating, setEstimating] = useState<string | null>(null);
  const { data, loading, error, reload } = useQuery(
    async () => unwrap(await supabase.from('loan_products').select('*').eq('is_active', true).order('name')),
    [],
  );
  useEffect(() => {
    const channel = supabase.channel('borrower-loan-products')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'loan_products' }, () => reload())
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [reload]);
  const products = useMemo(() => data ?? [], [data]);
  const notificationProductId = searchParams.get('product');
  useEffect(() => {
    if (loading || !notificationProductId || !products.some((product) => product.id === notificationProductId)) return;
    const productCard = document.getElementById(`loan-product-${notificationProductId}`);
    productCard?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    productCard?.focus({ preventScroll: true });
  }, [loading, notificationProductId, products]);
  const visible = (() => {
    const term = search.trim().toLowerCase();
    return products
      .filter((product) => {
        const matchesSearch = !term || `${product.name} ${product.description ?? ''}`.toLowerCase().includes(term);
        return matchesSearch && (loanType === 'all' || product.loan_type === loanType);
      })
      .sort((a, b) => {
        if (sort === 'rate') return a.annual_interest_rate - b.annual_interest_rate || a.name.localeCompare(b.name);
        if (sort === 'amount') return a.min_amount - b.min_amount || a.name.localeCompare(b.name);
        return a.name.localeCompare(b.name);
      });
  })();

  if (loading) return <PageLoader />;
  if (error && !data) return <ErrorState title="Loan products could not be loaded" message={error} onRetry={reload} />;

  return (
    <div>
      <PageHeader title="Loan products" subtitle="Choose the loan that fits your farm or agri-business. Interest is charged on the declining balance." />
      {products.length === 0 ? (
        <EmptyState title="No loan products are open right now" action={<button type="button" className={buttonClass('secondary')} onClick={reload}>Refresh</button>}>
          New products appear here as soon as they open. Check back soon, or refresh to see the latest.
        </EmptyState>
      ) : (
        <>
          <FilterBar className="mb-5">
              <Field label="Search products" htmlFor="product-search">
                <TextInput id="product-search" type="search" placeholder="Product name or description" value={search} onChange={(event) => setSearch(event.target.value)} />
              </Field>
              <Field label="Loan type" htmlFor="product-type">
                <Select id="product-type" value={loanType} onChange={(event) => setLoanType(event.target.value as typeof loanType)}>
                  <option value="all">All loan types</option>
                  {(Object.keys(LOAN_TYPE_LABELS) as LoanType[]).map((type) => <option key={type} value={type}>{LOAN_TYPE_LABELS[type]}</option>)}
                </Select>
              </Field>
              <Field label="Sort by" htmlFor="product-sort">
                <Select id="product-sort" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>
                  <option value="name">Name</option>
                  <option value="rate">Lowest interest rate</option>
                  <option value="amount">Lowest starting amount</option>
                </Select>
              </Field>
          </FilterBar>
          {visible.length === 0 ? (
            <EmptyState title="No products match these filters" action={<button type="button" className={buttonClass('secondary')} onClick={() => { setSearch(''); setLoanType('all'); setSort('name'); }}>Reset filters</button>}>
              Try a different search or loan type.
            </EmptyState>
          ) : (
            <div className="grid gap-5 md:grid-cols-2">
              {visible.map((p) => (
                <div
                  key={p.id}
                  id={`loan-product-${p.id}`}
                  tabIndex={-1}
                  className="min-w-0 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crop"
                >
                <Card className={`flex h-full flex-col ${notificationProductId === p.id ? 'ring-2 ring-crop ring-offset-2' : ''}`}>
                  <div className="flex items-start justify-between gap-3">
                    <Display as="h2" className="text-xl">{p.name}</Display>
                    <Badge tone="green">{LOAN_TYPE_LABELS[p.loan_type]}</Badge>
                  </div>
                  {p.description && <p className="mt-2 text-sm text-ink-muted">{p.description}</p>}
                  <dl className="mt-4 grid grid-cols-1 gap-3 text-sm min-[420px]:grid-cols-3">
                    <div>
                      <dt className="text-xs text-ink-muted">Amount</dt>
                      <dd className="font-medium tabular-nums">{formatPHP(p.min_amount)} – {formatPHP(p.max_amount)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-ink-muted">Interest</dt>
                      <dd className="font-medium">{p.annual_interest_rate}% per year</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-ink-muted">Term</dt>
                      <dd className="font-medium">{formatTermRange(productTermOptions(p))}</dd>
                    </div>
                  </dl>
                  <div className="mt-4">
                    <p className="text-xs text-ink-muted">Documents you will need</p>
                    <ul className="mt-1.5 flex flex-wrap gap-1.5">
                      {p.required_documents.map((d) => (
                        <li key={d}><Badge>{DOCUMENT_LABELS[d]}</Badge></li>
                      ))}
                      {p.required_documents.length === 0 && <li className="text-sm text-ink-muted">None</li>}
                    </ul>
                  </div>
                  {estimating === p.id && (
                    <div className="mt-4">
                      <RepaymentEstimator
                        idPrefix={`est-${p.id}`}
                        minAmount={p.min_amount}
                        maxAmount={p.max_amount}
                        terms={productTermOptions(p)}
                        annualRate={p.annual_interest_rate}
                      />
                    </div>
                  )}
                  <div className="mt-auto flex flex-wrap gap-2 pt-5">
                    <Link to={`/app/applications/new?product=${p.id}`} className={buttonClass('primary')}>Apply for this loan</Link>
                    <button type="button" aria-expanded={estimating === p.id} onClick={() => setEstimating(estimating === p.id ? null : p.id)} className={buttonClass('secondary')}>
                      <Icon name="calculator" className="h-4 w-4" />
                      {estimating === p.id ? 'Hide estimator' : 'Estimate repayment'}
                    </button>
                  </div>
                </Card>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
