import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Alert, Badge, Button, Card, DefinitionGrid, Display, Field, PageHeader, PageLoader, Select, TextInput, Textarea,
} from '../../components/ui';
import { buttonClass } from '../../components/ui-utils';
import ApplicationTimeline from '../../components/ApplicationTimeline';
import { refreshNotifications } from '../../lib/notifications';
import { useAuth } from '../../context/AuthContext';
import { useQuery } from '../../hooks/useQuery';
import { STORAGE_BUCKETS, openStoredFile, sanitizeFileName, supabase } from '../../lib/supabase';
import { logActivity } from '../../lib/activity';
import {
  APPLICATION_STATUS_LABELS, APPLICATION_STATUS_TONE, DOCUMENT_LABELS, FARM_LIVELIHOODS, LIVELIHOOD_LABELS,
  type ApplicationDocument, type DocumentType, type LivelihoodType, type LoanApplication, type LoanApplicationUpdate, type LoanProduct,
} from '../../types/domain';
import { formatDate, formatDateTime } from '../../utils/dates';
import { getErrorMessage, unwrap, unwrapMaybe } from '../../utils/errors';
import { estimateLoan, formatTermRange, productTermOptions } from '../../utils/amortization';
import { formatPHP, parseMoneyInput, sanitizeMoneyTyping, toDbAmount, toDecimal } from '../../utils/money';
import {
  DOCUMENT_FILE_RULES, collectErrors, fileAccept, getMissingProfileFields, hasErrors, nullIfBlank, validateFile, validateRequiredText, type FieldErrors,
} from '../../utils/validators';

interface FormState {
  productId: string;
  requestedAmount: string;
  termMonths: string;
  purpose: string;
  livelihood: LivelihoodType | '';
  businessOrFarmName: string;
  farmBusinessAddress: string;
  farmSizeHectares: string;
  mainCommodity: string;
  yearsInOperation: string;
  employerName: string;
  monthlyIncome: string;
  monthlyObligations: string;
}
type Key = keyof FormState;

const EMPTY: FormState = {
  productId: '', requestedAmount: '', termMonths: '', purpose: '', livelihood: '', businessOrFarmName: '', farmBusinessAddress: '',
  farmSizeHectares: '', mainCommodity: '', yearsInOperation: '', employerName: '', monthlyIncome: '', monthlyObligations: '',
};
const CORE_DOCUMENT_TYPES: DocumentType[] = ['valid_id', 'proof_of_address', 'proof_of_income'];
const DOCUMENT_GUIDANCE: Partial<Record<DocumentType, string>> = {
  valid_id: 'Upload a clear, readable government-issued ID. If it has two sides, upload both sides as separate files.',
  proof_of_address: 'For a double-sided document, upload front and back separately, or combine both sides into one PDF.',
  proof_of_income: 'Upload a clear record that supports your stated income, such as a payslip or income statement.',
};

function fromApplication(a: LoanApplication): FormState {
  return {
    productId: a.product_id,
    requestedAmount: String(a.requested_amount),
    termMonths: String(a.term_months),
    purpose: a.purpose,
    livelihood: a.livelihood,
    businessOrFarmName: a.business_or_farm_name ?? '',
    farmBusinessAddress: a.farm_business_address ?? '',
    farmSizeHectares: a.farm_size_hectares?.toString() ?? '',
    mainCommodity: a.main_commodity ?? '',
    yearsInOperation: a.years_in_operation?.toString() ?? '',
    employerName: a.employer_name ?? '',
    monthlyIncome: String(a.monthly_income),
    monthlyObligations: String(a.declared_monthly_obligations),
  };
}

function validate(form: FormState, product: LoanProduct | undefined): FieldErrors<Key> {
  const amount = parseMoneyInput(form.requestedAmount);
  const income = parseMoneyInput(form.monthlyIncome);
  const obligations = form.monthlyObligations.trim() ? parseMoneyInput(form.monthlyObligations) : toDecimal(0);
  const term = /^\d+$/.test(form.termMonths) ? Number(form.termMonths) : null;

  return collectErrors<Key>({
    productId: product ? null : 'Choose a loan product.',
    requestedAmount: !amount
      ? 'Enter an amount in pesos, up to 2 decimals.'
      : product && (amount.lt(product.min_amount) || amount.gt(product.max_amount))
        ? `Amount must be between ${formatPHP(product.min_amount)} and ${formatPHP(product.max_amount)}.`
        : null,
    termMonths: product && productTermOptions(product).length === 0
      ? 'This product has no terms available in the 6–24 month application range.'
      : term === null
        ? 'Choose a term in months.'
      : product && !productTermOptions(product).includes(term)
        ? `Choose a term of ${formatTermRange(productTermOptions(product))}.`
        : null,
    purpose: validateRequiredText(form.purpose, 'the purpose of the loan', 10, 500),
    livelihood: form.livelihood ? null : 'Choose your livelihood.',
    businessOrFarmName: null,
    farmBusinessAddress: null,
    farmSizeHectares: !form.farmSizeHectares.trim() || /^\d+(\.\d{1,2})?$/.test(form.farmSizeHectares.trim()) ? null : 'Enter hectares, up to 2 decimals.',
    mainCommodity: null,
    yearsInOperation: !form.yearsInOperation.trim() || /^\d+(\.\d)?$/.test(form.yearsInOperation.trim()) ? null : 'Enter years, up to 1 decimal.',
    employerName: null,
    monthlyIncome: income ? null : 'Enter your monthly income (use 0 if none).',
    monthlyObligations: obligations ? null : 'Enter a valid amount, or leave blank for none.',
  });
}

export default function ApplicationForm() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const isNew = !id;

  const productsQ = useQuery(async () => unwrap(await supabase.from('loan_products').select('*').eq('is_active', true).order('name')), []);
  const reloadProducts = productsQ.reload;
  useEffect(() => {
    const channel = supabase.channel(`borrower-application-products:${user?.id ?? 'guest'}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'loan_products' }, () => reloadProducts())
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [user?.id, reloadProducts]);
  const appQ = useQuery<LoanApplication | null>(
    async () => (id ? unwrapMaybe<LoanApplication>(await supabase.from('loan_applications').select('*').eq('id', id).maybeSingle()) : null),
    [id],
  );
  const docsQ = useQuery<ApplicationDocument[]>(
    async () => (id ? unwrap(await supabase.from('application_documents').select('*').eq('application_id', id).order('uploaded_at')) : ([] as ApplicationDocument[])),
    [id],
  );

  const [form, setForm] = useState<FormState>({ ...EMPTY, productId: searchParams.get('product') ?? '' });
  const [errors, setErrors] = useState<FieldErrors<Key>>({});
  const [banner, setBanner] = useState<{ tone: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState<'save' | 'submit' | 'cancel' | null>(null);
  const [uploading, setUploading] = useState<DocumentType | null>(null);
  const actionLock = useRef(false);

  const app = appQ.data;
  const products = productsQ.data ?? [];
  const docs = docsQ.data ?? [];

  useEffect(() => {
    if (app) setForm(fromApplication(app));
  }, [app]);

  const product = products.find((p) => p.id === form.productId);
  const editable = isNew || app?.status === 'draft';
  const selectableProducts = products.filter((p) => p.is_active || p.id === form.productId);
  const showFarmFields = form.livelihood !== '' && FARM_LIVELIHOODS.includes(form.livelihood);

  const requiredDocs = product?.required_documents ?? [];
  const missingDocs = requiredDocs.filter((t) => !docs.some((d) => d.document_type === t));
  const missingProfile = getMissingProfileFields(profile);

  /* Same helper as the products estimator and the applications list; it mirrors the database's calc_installment()/schedule. */
  const amountDec = parseMoneyInput(form.requestedAmount);
  const termNum = /^\d+$/.test(form.termMonths) ? Number(form.termMonths) : null;
  const termOptions = useMemo(() => (product ? productTermOptions(product) : []), [product]);
  const estimate = useMemo(
    () => (product && amountDec && amountDec.gte(product.min_amount) && amountDec.lte(product.max_amount) && termNum !== null && termOptions.includes(termNum)
      ? estimateLoan(amountDec, product.annual_interest_rate, termNum)
      : null),
    // amountDec is a fresh object each render; key on its value instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [product, amountDec?.toFixed(2), termNum, termOptions],
  );

  const set = (key: Key) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const setMoney = (key: Key) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: sanitizeMoneyTyping(e.target.value) }));

  function buildPayload(): LoanApplicationUpdate {
    return {
      product_id: form.productId,
      requested_amount: toDbAmount(parseMoneyInput(form.requestedAmount)!),
      term_months: Number(form.termMonths),
      purpose: form.purpose.trim(),
      livelihood: form.livelihood as LivelihoodType,
      business_or_farm_name: showFarmFields ? nullIfBlank(form.businessOrFarmName) : null,
      farm_business_address: showFarmFields ? nullIfBlank(form.farmBusinessAddress) : null,
      farm_size_hectares: showFarmFields && form.farmSizeHectares.trim() ? Number(form.farmSizeHectares) : null,
      main_commodity: showFarmFields ? nullIfBlank(form.mainCommodity) : null,
      years_in_operation: showFarmFields && form.yearsInOperation.trim() ? Number(form.yearsInOperation) : null,
      employer_name: !showFarmFields ? nullIfBlank(form.employerName) : null,
      monthly_income: toDbAmount(parseMoneyInput(form.monthlyIncome)!),
      declared_monthly_obligations: form.monthlyObligations.trim() ? toDbAmount(parseMoneyInput(form.monthlyObligations)!) : 0,
    };
  }

  /** Validates and saves. Returns true on success. */
  async function persist(): Promise<boolean> {
    const found = validate(form, product);
    setErrors(found);
    if (hasErrors(found)) {
      setBanner({ tone: 'error', text: 'Please fix the highlighted fields.' });
      return false;
    }
    if (!user) return false;
    const payload = buildPayload();

    if (isNew) {
      const { data, error } = await supabase
        .from('loan_applications')
        .insert({ ...payload, product_id: form.productId, requested_amount: payload.requested_amount as number, term_months: payload.term_months as number, purpose: payload.purpose as string, livelihood: payload.livelihood as LivelihoodType, monthly_income: payload.monthly_income as number, borrower_id: user.id, status: 'draft' })
        .select('id')
        .single();
      if (error) {
        setBanner({ tone: 'error', text: getErrorMessage(error) });
        return false;
      }
      navigate(`/app/applications/${data.id}`, { replace: true, state: { saved: true } });
      return true;
    }
    const { error } = await supabase.from('loan_applications').update(payload).eq('id', id!);
    if (error) {
      setBanner({ tone: 'error', text: getErrorMessage(error) });
      return false;
    }
    return true;
  }

  async function handleSave() {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy('save');
    setBanner(null);
    try {
      const ok = await persist();
      if (ok && !isNew) {
        setBanner({ tone: 'success', text: 'Draft saved.' });
        appQ.reload();
      }
    } catch (err) {
      setBanner({ tone: 'error', text: getErrorMessage(err) });
    } finally {
      actionLock.current = false;
      setBusy(null);
    }
  }

  async function handleSubmit() {
    if (!app || actionLock.current) return;
    actionLock.current = true;
    setBusy('submit');
    setBanner(null);
    try {
      if (missingProfile.length > 0) throw new Error(`Complete your profile first (missing: ${missingProfile.join(', ')}).`);
      if (!(await persist())) return;
      if (missingDocs.length > 0) throw new Error(`Upload the required documents first: ${missingDocs.map((t) => DOCUMENT_LABELS[t]).join(', ')}.`);
      if (!window.confirm('Submit this application? You will not be able to edit it afterwards.')) return;
      const { error } = await supabase.from('loan_applications').update({ status: 'submitted' }).eq('id', app.id);
      if (error) throw error;
      logActivity(
        'Loan application submitted',
        'loans_payments',
        `${app.application_no} submitted for ${product?.name ?? 'an agricultural loan'}.`,
      );
      setBanner({ tone: 'success', text: 'Application submitted. We will notify you once it is reviewed.' });
      appQ.reload();
      refreshNotifications();
    } catch (err) {
      setBanner({ tone: 'error', text: getErrorMessage(err) });
    } finally {
      actionLock.current = false;
      setBusy(null);
    }
  }

  async function handleCancel() {
    if (!app || actionLock.current || !window.confirm('Cancel this application? This cannot be undone.')) return;
    actionLock.current = true;
    setBusy('cancel');
    try {
      const { error } = await supabase.from('loan_applications').update({ status: 'cancelled' }).eq('id', app.id);
      if (error) throw error;
      refreshNotifications();
      navigate('/app/applications');
    } catch (err) {
      setBanner({ tone: 'error', text: getErrorMessage(err) });
    } finally {
      actionLock.current = false;
      setBusy(null);
    }
  }

  async function handleUpload(type: DocumentType, file: File | undefined, replaceDocumentId?: string) {
    if (!file || !user || !app) return;
    const problem = validateFile(file, DOCUMENT_FILE_RULES);
    if (problem) {
      setBanner({ tone: 'error', text: problem });
      return;
    }
    setUploading(type);
    setBanner(null);
    const path = `${user.id}/${app.id}/${crypto.randomUUID()}-${sanitizeFileName(file.name)}`;
    const replacedDocument = replaceDocumentId ? docs.find((doc) => doc.id === replaceDocumentId) : undefined;
    let uploadedPath: string | null = null;
    let insertedDocumentId: string | null = null;
    try {
      const up = await supabase.storage.from(STORAGE_BUCKETS.applicationDocuments).upload(path, file, { contentType: file.type, upsert: false });
      if (up.error) throw up.error;
      uploadedPath = path;
      const ins = await supabase.from('application_documents').insert({
        application_id: app.id,
        document_type: type,
        storage_path: path,
        file_name: file.name,
        mime_type: file.type,
        file_size_bytes: file.size,
      }).select('id').single();
      if (ins.error) throw ins.error;
      insertedDocumentId = ins.data.id;

      if (replacedDocument) {
        const removedRow = await supabase.from('application_documents').delete().eq('id', replacedDocument.id);
        if (removedRow.error) throw removedRow.error;
        const removedFile = await supabase.storage.from(STORAGE_BUCKETS.applicationDocuments).remove([replacedDocument.storage_path]);
        setBanner(removedFile.error
          ? { tone: 'info', text: `Replacement uploaded, but the old file could not be removed from storage: ${removedFile.error.message}` }
          : { tone: 'success', text: 'Document replaced.' });
      } else {
        setBanner({ tone: 'success', text: 'Document uploaded.' });
      }
      docsQ.reload();
    } catch (err) {
      const cleanupMessages: string[] = [];
      if (insertedDocumentId) {
        const cleanupRow = await supabase.from('application_documents').delete().eq('id', insertedDocumentId);
        if (cleanupRow.error) cleanupMessages.push(`new document record cleanup failed: ${cleanupRow.error.message}`);
      }
      if (uploadedPath) {
        const cleanupFile = await supabase.storage.from(STORAGE_BUCKETS.applicationDocuments).remove([uploadedPath]);
        if (cleanupFile.error) cleanupMessages.push(`new file cleanup failed: ${cleanupFile.error.message}`);
      }
      setBanner({ tone: 'error', text: [getErrorMessage(err), ...cleanupMessages].join(' · ') });
    } finally {
      setUploading(null);
    }
  }

  async function handleDeleteDoc(doc: ApplicationDocument) {
    if (!window.confirm(`Remove ${doc.file_name}?`)) return;
    const deleted = await supabase.from('application_documents').delete().eq('id', doc.id);
    if (deleted.error) {
      setBanner({ tone: 'error', text: getErrorMessage(deleted.error) });
      return;
    }
    const removedFile = await supabase.storage.from(STORAGE_BUCKETS.applicationDocuments).remove([doc.storage_path]);
    setBanner(removedFile.error
      ? { tone: 'info', text: `Document record removed, but the stored file could not be removed: ${removedFile.error.message}` }
      : { tone: 'success', text: 'Document removed.' });
    docsQ.reload();
  }

  async function handleView(doc: ApplicationDocument) {
    try {
      await openStoredFile(STORAGE_BUCKETS.applicationDocuments, doc.storage_path);
    } catch (err) {
      setBanner({ tone: 'error', text: getErrorMessage(err) });
    }
  }

  if (productsQ.loading || appQ.loading || docsQ.loading) return <PageLoader />;
  if (productsQ.error || appQ.error || docsQ.error) {
    return (
      <Alert tone="error" title="The application could not be loaded">
        <p>{productsQ.error ?? appQ.error ?? docsQ.error}</p>
        <Button type="button" variant="secondary" className="mt-3" onClick={() => {
          productsQ.reload();
          appQ.reload();
          docsQ.reload();
        }}>
          Try again
        </Button>
      </Alert>
    );
  }
  if (!isNew && !app) {
    return (
      <Alert tone="error" title="Application not found">
        <Link to="/app/applications" className="inline-flex min-h-11 items-center font-semibold underline">Back to applications</Link>
      </Alert>
    );
  }

  const docTypes: DocumentType[] = Array.from(new Set<DocumentType>([...CORE_DOCUMENT_TYPES, ...requiredDocs, 'other']));

  return (
    <div className="space-y-6">
      <PageHeader
        title={isNew ? 'New loan application' : app!.application_no}
        subtitle={isNew ? 'Save a draft any time. You can upload documents once the draft is saved.' : undefined}
        actions={app ? <Badge tone={APPLICATION_STATUS_TONE[app.status]}>{APPLICATION_STATUS_LABELS[app.status]}</Badge> : undefined}
      />

      {banner && <Alert tone={banner.tone}>{banner.text}</Alert>}
      {app && (
        <Card>
          <Display as="h2" className="mb-4 text-lg">Application progress</Display>
          <ApplicationTimeline application={app} />
        </Card>
      )}
      {app?.status === 'rejected' && (
        <Alert tone="error" title="This application was not approved">
          <p className="break-words whitespace-pre-wrap">{app.rejection_reason ?? 'No reason was provided.'}</p>
          <Link to="/app/products" className={buttonClass('secondary', 'mt-3')}>Explore loan options</Link>
        </Alert>
      )}
      {app?.status === 'approved' && (
        <Alert tone="success" title="Approved">
          Your loan has been created. <Link to="/app/loans" className="inline-flex min-h-11 items-center font-semibold underline">View my loans</Link>
        </Alert>
      )}
      {app && app.status !== 'draft' && (
        <Alert tone="info">
          Submitted {formatDateTime(app.submitted_at)}. This application can no longer be edited.
        </Alert>
      )}
      {editable && missingProfile.length > 0 && (
        <Alert tone="warning" title="Your profile is incomplete">
          Add your {missingProfile.join(', ')} before submitting. <Link to="/app/profile" className="inline-flex min-h-11 items-center font-semibold underline">Open profile</Link>
        </Alert>
      )}

      <Card>
        <Display as="h2" className="mb-4 text-lg">Loan details</Display>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Loan product" htmlFor="productId" error={errors.productId} className="sm:col-span-2" required>
            <Select
              id="productId"
              value={form.productId}
              onChange={(event) => setForm((current) => ({ ...current, productId: event.target.value, termMonths: '' }))}
              disabled={!editable || !isNew}
              invalid={!!errors.productId}
            >
              <option value="">Select a product…</option>
              {selectableProducts.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Field>
          <Field
            label="Amount requested (₱)" htmlFor="requestedAmount" error={errors.requestedAmount} required
            hint={product ? `${formatPHP(product.min_amount)} to ${formatPHP(product.max_amount)}` : undefined}
          >
            <TextInput id="requestedAmount" inputMode="decimal" value={form.requestedAmount} onChange={setMoney('requestedAmount')} disabled={!editable} invalid={!!errors.requestedAmount} />
          </Field>
          <Field
            label="Term (months)" htmlFor="termMonths" error={errors.termMonths} required
            hint={product
              ? termOptions.length > 0
                ? `Choose ${formatTermRange(termOptions)}`
                : 'No terms are available for this product in the 6–24 month range.'
              : undefined}
          >
            {product ? (
              <Select
                id="termMonths"
                value={termOptions.length > 0 ? form.termMonths : ''}
                onChange={(event) => setForm((f) => ({ ...f, termMonths: event.target.value }))}
                disabled={!editable || termOptions.length === 0}
                invalid={!!errors.termMonths}
              >
                <option value="">Select a term…</option>
                {termOptions.map((term) => <option key={term} value={term}>{term} months</option>)}
              </Select>
            ) : (
              <TextInput id="termMonths" inputMode="numeric" value={form.termMonths} onChange={(e) => setForm((f) => ({ ...f, termMonths: e.target.value.replace(/\D/g, '').slice(0, 3) }))} disabled={!editable} invalid={!!errors.termMonths} />
            )}
          </Field>
          {product && estimate && (
            <div className="rounded-lg bg-forest-soft px-4 py-3 text-sm text-forest sm:col-span-2" aria-live="polite">
              Estimated monthly installment: <strong className="tabular-nums">{formatPHP(estimate.installment)}</strong> at {product.annual_interest_rate}% per year,
              about <span className="tabular-nums">{formatPHP(estimate.totalPayable)}</span> in total. The final schedule is set when the loan is approved.
            </div>
          )}
          <Field label="What will the loan be used for?" htmlFor="purpose" error={errors.purpose} className="sm:col-span-2" required>
            <Textarea id="purpose" rows={3} value={form.purpose} onChange={set('purpose')} disabled={!editable} invalid={!!errors.purpose} />
          </Field>
        </div>
      </Card>

      <Card>
        <Display as="h2" className="mb-4 text-lg">Livelihood and income</Display>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Main livelihood" htmlFor="livelihood" error={errors.livelihood} className="sm:col-span-2" required>
            <Select id="livelihood" value={form.livelihood} onChange={set('livelihood')} disabled={!editable} invalid={!!errors.livelihood}>
              <option value="">Select…</option>
              {(Object.keys(LIVELIHOOD_LABELS) as LivelihoodType[]).map((k) => <option key={k} value={k}>{LIVELIHOOD_LABELS[k]}</option>)}
            </Select>
          </Field>
          {showFarmFields && (
            <>
              <Field label="Farm or business name" htmlFor="businessOrFarmName">
                <TextInput id="businessOrFarmName" value={form.businessOrFarmName} onChange={set('businessOrFarmName')} disabled={!editable} />
              </Field>
              <Field label="Main commodity" htmlFor="mainCommodity" hint="For example: rice, hogs, vegetables">
                <TextInput id="mainCommodity" value={form.mainCommodity} onChange={set('mainCommodity')} disabled={!editable} />
              </Field>
              <Field label="Farm or business address" htmlFor="farmBusinessAddress" className="sm:col-span-2">
                <TextInput id="farmBusinessAddress" value={form.farmBusinessAddress} onChange={set('farmBusinessAddress')} disabled={!editable} />
              </Field>
              <Field label="Farm size (hectares)" htmlFor="farmSizeHectares" error={errors.farmSizeHectares}>
                <TextInput id="farmSizeHectares" inputMode="decimal" value={form.farmSizeHectares} onChange={set('farmSizeHectares')} disabled={!editable} invalid={!!errors.farmSizeHectares} />
              </Field>
              <Field label="Years in operation" htmlFor="yearsInOperation" error={errors.yearsInOperation}>
                <TextInput id="yearsInOperation" inputMode="decimal" value={form.yearsInOperation} onChange={set('yearsInOperation')} disabled={!editable} invalid={!!errors.yearsInOperation} />
              </Field>
            </>
          )}
          {form.livelihood !== '' && !showFarmFields && (
            <Field label="Employer name" htmlFor="employerName" className="sm:col-span-2">
              <TextInput id="employerName" value={form.employerName} onChange={set('employerName')} disabled={!editable} />
            </Field>
          )}
          <Field label="Monthly income (₱)" htmlFor="monthlyIncome" error={errors.monthlyIncome} required>
            <TextInput id="monthlyIncome" inputMode="decimal" value={form.monthlyIncome} onChange={setMoney('monthlyIncome')} disabled={!editable} invalid={!!errors.monthlyIncome} />
          </Field>
          <Field label="Monthly loan payments you already make (₱)" htmlFor="monthlyObligations" error={errors.monthlyObligations} hint="Leave blank if none.">
            <TextInput id="monthlyObligations" inputMode="decimal" value={form.monthlyObligations} onChange={setMoney('monthlyObligations')} disabled={!editable} invalid={!!errors.monthlyObligations} />
          </Field>
        </div>
      </Card>

      {!isNew && app && (
        <Card>
          <Display as="h2" className="mb-1 text-lg">Supporting documents</Display>
          <p className="mb-4 text-sm text-ink-muted">Accepted formats: JPEG, PNG or PDF, up to 10 MB per file.</p>
          {product && editable && missingDocs.length > 0 && (
            <Alert tone="warning" className="mb-4">Still needed: {missingDocs.map((t) => DOCUMENT_LABELS[t]).join(', ')}.</Alert>
          )}
          {docsQ.error && <Alert tone="error" className="mb-4">{docsQ.error}</Alert>}
          <ul className="divide-y divide-line">
            {docTypes.map((type) => {
              const uploaded = docs.filter((d) => d.document_type === type);
              const required = requiredDocs.includes(type);
              return (
                <li key={type} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                      {DOCUMENT_LABELS[type]}
                      {uploaded.length ? <Badge tone="green">{`Uploaded${uploaded.length > 1 ? ` · ${uploaded.length}` : ''}`}</Badge>
                        : required ? <Badge tone="amber">Required</Badge> : <Badge>Optional</Badge>}
                    </p>
                    {editable && (
                      <label className={buttonClass('secondary', 'cursor-pointer')}>
                        {uploading === type ? 'Uploading…' : uploaded.length ? 'Add another' : 'Choose file'}
                        <input
                          type="file"
                          className="sr-only"
                          accept={fileAccept(DOCUMENT_FILE_RULES)}
                          disabled={uploading !== null}
                          onChange={(e) => {
                            void handleUpload(type, e.target.files?.[0]);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    )}
                  </div>
                  {DOCUMENT_GUIDANCE[type] && <p className="mt-1 text-xs text-ink-muted">{DOCUMENT_GUIDANCE[type]}</p>}
                  {uploading === type && <p className="mt-2 text-sm text-ink-muted" role="status" aria-live="polite">Uploading {DOCUMENT_LABELS[type]}…</p>}
                  {uploaded.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {uploaded.map((d) => (
                        <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-1.5 text-sm">
                          <span className="min-w-0 truncate">{d.file_name} <span className="text-xs text-ink-muted">· {formatDate(d.uploaded_at.slice(0, 10))}</span></span>
                          <span className="flex flex-wrap items-center gap-3">
                            <button type="button" onClick={() => void handleView(d)} className="inline-flex min-h-11 items-center font-semibold text-forest hover:underline">View</button>
                            {editable && (
                              <label className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-forest hover:underline">
                                Replace
                                <input
                                  type="file"
                                  className="sr-only"
                                  accept={fileAccept(DOCUMENT_FILE_RULES)}
                                  disabled={uploading !== null}
                                  onChange={(e) => {
                                    void handleUpload(type, e.target.files?.[0], d.id);
                                    e.target.value = '';
                                  }}
                                />
                              </label>
                            )}
                            {editable && <button type="button" onClick={() => void handleDeleteDoc(d)} className="font-semibold text-red-700 hover:underline">Remove</button>}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {editable && (
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" onClick={handleSave} loading={busy === 'save'} disabled={busy !== null}>Save draft</Button>
          {!isNew && <Button onClick={handleSubmit} loading={busy === 'submit'} disabled={busy !== null}>Submit application</Button>}
          {!isNew && <Button variant="danger" onClick={handleCancel} loading={busy === 'cancel'} disabled={busy !== null}>Cancel application</Button>}
        </div>
      )}
      {!editable && <DefinitionGrid items={[{ label: 'Reviewed', value: formatDateTime(app?.reviewed_at) }]} />}
    </div>
  );
}
