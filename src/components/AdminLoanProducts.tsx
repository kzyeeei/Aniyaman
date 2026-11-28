import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { useQuery } from '../hooks/useQuery';
import { supabase } from '../lib/supabase';
import { logActivity } from '../lib/activity';
import { LOAN_TYPE_LABELS, DOCUMENT_LABELS, type DocumentType, type LoanProduct, type LoanType } from '../types/domain';
import { getErrorMessage } from '../utils/errors';
import { formatTermRange, productTermOptions } from '../utils/amortization';
import { formatPHP, parseMoneyInput, sanitizeMoneyTyping, toDbAmount } from '../utils/money';
import { Alert, Badge, Button, Card, EmptyState, Field, Modal, PageLoader, Select, Textarea, TextInput } from './ui';

interface ManagedLoanProduct extends LoanProduct {
  code?: string;
  interest_type?: 'declining_balance' | 'flat';
  payment_frequency?: 'weekly' | 'biweekly' | 'monthly' | 'quarterly';
  allowed_terms?: number[];
  created_by?: string | null;
}

interface ProductForm {
  name: string;
  code: string;
  description: string;
  minAmount: string;
  maxAmount: string;
  interestRate: string;
  interestType: 'declining_balance' | 'flat';
  loanType: LoanType;
  termOptions: string;
  paymentFrequency: 'weekly' | 'biweekly' | 'monthly' | 'quarterly';
  requiredDocuments: DocumentType[];
  isActive: boolean;
}

const EMPTY_FORM: ProductForm = {
  name: '',
  code: '',
  description: '',
  minAmount: '',
  maxAmount: '',
  interestRate: '',
  interestType: 'declining_balance',
  loanType: 'crop_production',
  termOptions: '3, 6, 9, 12',
  paymentFrequency: 'monthly',
  requiredDocuments: ['valid_id', 'proof_of_address'],
  isActive: true,
};

function termsFromText(value: string): number[] | null {
  const entries = value.split(',').map((term) => term.trim());
  if (entries.length === 0 || entries.some((term) => !/^\d+$/.test(term))) return null;
  const terms = [...new Set(entries.map(Number))].sort((a, b) => a - b);
  return terms.every((term) => Number.isSafeInteger(term) && term > 0) ? terms : null;
}

export default function AdminLoanProducts() {
  const { role, user } = useAuth();
  const admin = role === 'admin';
  const productsQuery = useQuery(async () => {
    const result = await supabase.from('loan_products').select('*').order('name');
    if (result.error) throw result.error;
    return (result.data ?? []) as ManagedLoanProduct[];
  }, []);
  const products = productsQuery.data ?? [];
  const { loading, error } = productsQuery;
  const reloadProducts = productsQuery.reload;
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ManagedLoanProduct | null>(null);
  const [form, setForm] = useState<ProductForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const channel = supabase.channel('admin-loan-products')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'loan_products' }, reloadProducts)
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [reloadProducts]);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setMessage(null);
    setModalOpen(true);
  }

  function openEdit(product: ManagedLoanProduct) {
    const allowedTerms = product.allowed_terms?.length
      ? product.allowed_terms
      : Array.from({ length: product.max_term_months - product.min_term_months + 1 }, (_, index) => product.min_term_months + index);
    setEditing(product);
    setForm({
      name: product.name,
      code: product.code ?? '',
      description: product.description ?? '',
      minAmount: String(product.min_amount),
      maxAmount: String(product.max_amount),
      interestRate: String(product.annual_interest_rate),
      interestType: product.interest_type ?? 'declining_balance',
      loanType: product.loan_type,
      termOptions: allowedTerms.join(', '),
      paymentFrequency: product.payment_frequency ?? 'monthly',
      requiredDocuments: product.required_documents,
      isActive: product.is_active,
    });
    setMessage(null);
    setModalOpen(true);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!admin) return;
    setMessage(null);
    const minAmount = parseMoneyInput(form.minAmount);
    const maxAmount = parseMoneyInput(form.maxAmount);
    const interestRate = parseMoneyInput(form.interestRate);
    const terms = termsFromText(form.termOptions);
    if (!form.name.trim()) { setMessage('Product name is required.'); return; }
    if (!form.code.trim()) { setMessage('Product code is required.'); return; }
    if (!minAmount || minAmount.lte(0) || !maxAmount || maxAmount.lt(minAmount)) {
      setMessage('Enter a valid amount range with max amount greater than or equal to min amount.');
      return;
    }
    if (!interestRate || interestRate.lt(0) || interestRate.gt(100)) {
      setMessage('Interest rate must be from 0% to 100%.');
      return;
    }
    if (!terms || terms.length === 0) { setMessage('Enter comma-separated positive whole-number term options in months.'); return; }
    if (!terms.some((term) => term >= 6 && term <= 24)) {
      setMessage('Include at least one borrower-selectable term between 6 and 24 months.');
      return;
    }

    setSaving(true);
    const payload = {
      loan_type: form.loanType,
      name: form.name.trim(),
      code: form.code.trim().toUpperCase().replace(/\s+/g, '_'),
      description: form.description.trim() || null,
      min_amount: toDbAmount(minAmount),
      max_amount: toDbAmount(maxAmount),
      annual_interest_rate: toDbAmount(interestRate),
      min_term_months: terms[0],
      max_term_months: terms[terms.length - 1],
      allowed_terms: terms,
      interest_type: form.interestType,
      payment_frequency: form.paymentFrequency,
      required_documents: form.requiredDocuments,
      is_active: form.isActive,
      created_by: editing ? editing.created_by ?? user?.id ?? null : user?.id ?? null,
    };

    const result = editing
      ? await supabase.from('loan_products').update(payload as never).eq('id', editing.id).select('*').single()
      : await supabase.from('loan_products').insert(payload as never).select('*').single();

    setSaving(false);
    if (result.error) {
      setMessage(getErrorMessage(result.error));
      return;
    }
    setModalOpen(false);
    logActivity(
      editing ? 'Loan product updated' : 'Loan product created',
      'admin',
      `${payload.name} (${payload.code}) ${editing ? 'was updated' : 'was created'}.`,
    );
    productsQuery.reload();
  }

  async function toggle(product: ManagedLoanProduct) {
    if (!admin) return;
    setMessage(null);
    const result = await supabase.from('loan_products').update({ is_active: !product.is_active } as never).eq('id', product.id);
    if (result.error) setMessage(getErrorMessage(result.error));
    else {
      logActivity(
        'Loan product updated',
        'admin',
        `${product.name} was set ${product.is_active ? 'inactive' : 'active'}.`,
      );
      productsQuery.reload();
    }
  }

  if (loading) return <PageLoader label="Loading loan products…" />;

  return (
    <div className="space-y-4">
      {error && <Alert tone="error" title="Loan products unavailable">{error}</Alert>}
      {message && <Alert tone="error">{message}</Alert>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm text-ink-muted">Manage borrower-selectable loan products and publishing status.</p>
        </div>
        {admin && <Button onClick={openCreate}>New loan product</Button>}
      </div>

      {products.length === 0 ? (
        <EmptyState title="No loan products" action={admin ? <Button onClick={openCreate}>Create a loan product</Button> : undefined}>
          No products are currently configured.
        </EmptyState>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {products.map((product) => (
            <Card key={product.id} className="min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-words font-semibold text-forest">{product.name}</p>
                  {product.code && <p className="mt-1 break-all text-xs text-ink-muted">{product.code}</p>}
                </div>
                <Badge tone={product.is_active ? 'green' : 'gray'}>{product.is_active ? 'Active' : 'Inactive'}</Badge>
              </div>
              {product.description && <p className="mt-2 text-sm text-ink-muted">{product.description}</p>}
              <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                <div><dt className="text-xs text-ink-muted">Amount range</dt><dd className="tabular-nums">{formatPHP(product.min_amount)} – {formatPHP(product.max_amount)}</dd></div>
                <div><dt className="text-xs text-ink-muted">Interest</dt><dd>{product.annual_interest_rate}% / year</dd></div>
                <div><dt className="text-xs text-ink-muted">Borrower terms</dt><dd>{formatTermRange(productTermOptions(product))}</dd></div>
              </dl>
              {admin && (
                <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
                  <Button variant="secondary" onClick={() => openEdit(product)}>Edit</Button>
                  <Button variant={product.is_active ? 'danger' : 'secondary'} onClick={() => void toggle(product)}>
                    {product.is_active ? 'Set inactive' : 'Set active'}
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Edit loan product' : 'New loan product'}>
        <form onSubmit={save} noValidate className="space-y-4">
          {message && <Alert tone="error">{message}</Alert>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Product name" htmlFor="product-name" required>
              <TextInput id="product-name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
            </Field>
            <Field label="Product code" htmlFor="product-code" required>
              <TextInput id="product-code" value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value })} />
            </Field>
          </div>
          <Field label="Description" htmlFor="product-description">
            <Textarea id="product-description" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Min amount (₱)" htmlFor="product-min">
              <TextInput id="product-min" inputMode="decimal" value={form.minAmount} onChange={(event) => setForm({ ...form, minAmount: sanitizeMoneyTyping(event.target.value) })} />
            </Field>
            <Field label="Max amount (₱)" htmlFor="product-max">
              <TextInput id="product-max" inputMode="decimal" value={form.maxAmount} onChange={(event) => setForm({ ...form, maxAmount: sanitizeMoneyTyping(event.target.value) })} />
            </Field>
            <Field label="Interest rate (%)" htmlFor="product-rate">
              <TextInput id="product-rate" inputMode="decimal" value={form.interestRate} onChange={(event) => setForm({ ...form, interestRate: sanitizeMoneyTyping(event.target.value) })} />
            </Field>
            <Field label="Loan type" htmlFor="product-loan-type">
              <Select id="product-loan-type" value={form.loanType} onChange={(event) => setForm({ ...form, loanType: event.target.value as LoanType })}>
                {(Object.keys(LOAN_TYPE_LABELS) as LoanType[]).map((type) => <option key={type} value={type}>{LOAN_TYPE_LABELS[type]}</option>)}
              </Select>
            </Field>
            <Field label="Interest method" htmlFor="product-interest-type">
              <Select id="product-interest-type" value={form.interestType} onChange={(event) => setForm({ ...form, interestType: event.target.value as ProductForm['interestType'] })}>
                <option value="declining_balance">Declining balance</option>
                <option value="flat">Flat</option>
              </Select>
            </Field>
            <Field label="Payment frequency" htmlFor="product-frequency">
              <Select id="product-frequency" value={form.paymentFrequency} onChange={(event) => setForm({ ...form, paymentFrequency: event.target.value as ProductForm['paymentFrequency'] })}>
                <option value="weekly">Weekly</option>
                <option value="biweekly">Biweekly</option>
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
              </Select>
            </Field>
          </div>
          <Field
            label="Term options (comma-separated months)"
            htmlFor="product-terms"
            hint="Include at least one term from 6 to 24 months. Only terms in this range are offered to borrowers."
          >
            <TextInput id="product-terms" value={form.termOptions} onChange={(event) => setForm({ ...form, termOptions: event.target.value })} />
          </Field>
          <Field label="Required documents" htmlFor="product-documents">
            <div id="product-documents" className="grid gap-2 sm:grid-cols-2">
              {(Object.keys(DOCUMENT_LABELS) as DocumentType[]).map((documentType) => (
                <label key={documentType} className="flex min-h-11 items-center gap-2 rounded-lg border border-line px-3 text-sm">
                  <input
                    type="checkbox"
                    checked={form.requiredDocuments.includes(documentType)}
                    onChange={(event) => setForm({
                      ...form,
                      requiredDocuments: event.target.checked
                        ? [...form.requiredDocuments, documentType]
                        : form.requiredDocuments.filter((item) => item !== documentType),
                    })}
                    className="h-4 w-4 accent-[var(--color-forest)]"
                  />
                  {DOCUMENT_LABELS[documentType]}
                </label>
              ))}
            </div>
          </Field>
          <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-ink">
            <input type="checkbox" checked={form.isActive} onChange={(event) => setForm({ ...form, isActive: event.target.checked })} className="h-4 w-4 accent-[var(--color-forest)]" />
            Active / published
          </label>
          <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" loading={saving}>{editing ? 'Save changes' : 'Create product'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
