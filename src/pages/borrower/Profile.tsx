import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Alert, Badge, Button, Card, Display, Field, Modal, Spinner, TextInput } from '../../components/ui';
import Icon from '../../components/Icon';
import ProfileAvatar from '../../components/ProfileAvatar';
import SecurityPinModal, { type SecurityCommitProof } from '../../components/SecurityPinModal';
import { useAuth } from '../../context/AuthContext';
import { useQuery } from '../../hooks/useQuery';
import { STORAGE_BUCKETS, sanitizeFileName, supabase } from '../../lib/supabase';
import { logActivity } from '../../lib/activity';
import { saveSecurityPin } from '../../lib/auth';
import { ROLE_LABELS } from '../../types/roles';
import type { Profile as ProfileRow } from '../../types/domain';
import { formatDate, phToday } from '../../utils/dates';
import { getErrorMessage, getPinServiceErrorMessage } from '../../utils/errors';
import {
  collectErrors,
  hasErrors,
  normalizeMobile,
  nullIfBlank,
  validateBirthDate,
  validateEmail,
  validateMobile,
  validateName,
  validatePassword,
  validatePin,
  validatePostalCode,
  validateRequiredText,
  type FieldErrors,
} from '../../utils/validators';

interface FormState {
  firstName: string;
  middleName: string;
  lastName: string;
  mobile: string;
  birthDate: string;
  addressLine: string;
  barangay: string;
  city: string;
  province: string;
  postalCode: string;
  email: string;
  newPassword: string;
  confirmPassword: string;
  newPin: string;
  confirmPin: string;
}

type Key = keyof FormState;
type Banner = { tone: 'success' | 'error'; text: string };
const displayOrDash = (value: string | null | undefined) => value?.trim() || '—';
const EMPTY: FormState = {
  firstName: '',
  middleName: '',
  lastName: '',
  mobile: '',
  birthDate: '',
  addressLine: '',
  barangay: '',
  city: '',
  province: '',
  postalCode: '',
  email: '',
  newPassword: '',
  confirmPassword: '',
  newPin: '',
  confirmPin: '',
};

function fromProfile(profile: ProfileRow | null, email: string | undefined): FormState {
  if (!profile) return { ...EMPTY, email: email ?? '' };
  return {
    firstName: profile.first_name,
    middleName: profile.middle_name ?? '',
    lastName: profile.last_name,
    mobile: profile.mobile_number ?? '',
    birthDate: profile.birth_date ?? '',
    addressLine: profile.address_line ?? '',
    barangay: profile.barangay ?? '',
    city: profile.city_municipality ?? '',
    province: profile.province ?? '',
    postalCode: profile.postal_code ?? '',
    email: email ?? profile.email,
    newPassword: '',
    confirmPassword: '',
    newPin: '',
    confirmPin: '',
  };
}

const PERSONAL_KEYS: Key[] = ['firstName', 'middleName', 'lastName', 'mobile', 'birthDate', 'addressLine', 'barangay', 'city', 'province', 'postalCode'];
const digitsOnly = (value: string) => value.replace(/\D/g, '').slice(0, 6);

export default function Profile() {
  const { user, profile, profileError, sessionStatus, sessionWarning, refreshProfile, refreshAccount, updateProfile, updatePassword } = useAuth();
  const baseline = useMemo(() => fromProfile(profile, user?.email), [profile, user?.email]);
  const pinStatus = useQuery(async () => {
    if (!user) return false;
    const { data, error } = await supabase.rpc('get_borrower_pin_status');
    if (error) throw error;
    return data;
  }, [user?.id]);

  const [form, setForm] = useState<FormState>(baseline);
  const [errors, setErrors] = useState<FieldErrors<Key>>({});
  const [modalOpen, setModalOpen] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const pinCommitted = useRef(false);
  const [pinControlsOpen, setPinControlsOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarSaving, setAvatarSaving] = useState(false);
  const [avatarFileKey, setAvatarFileKey] = useState(0);
  const avatarLock = useRef(false);

  const [pinFields, setPinFields] = useState({ current: '', next: '', confirm: '' });
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinMessage, setPinMessage] = useState<Banner | null>(null);
  const [pinSaving, setPinSaving] = useState(false);
  const pinSaveLock = useRef(false);
  const [verifyPin, setVerifyPin] = useState('');
  const [verifyMessage, setVerifyMessage] = useState<Banner | null>(null);
  const [verifySaving, setVerifySaving] = useState(false);
  const pinVerifyLock = useRef(false);

  useEffect(() => {
    if (!avatarPreview) return;
    return () => URL.revokeObjectURL(avatarPreview);
  }, [avatarPreview]);

  function openEditor() {
    setForm(baseline);
    setErrors({});
    setModalOpen(true);
  }

  function closeEditor() {
    setModalOpen(false);
    setErrors({});
    setForm(baseline);
  }

  function changeField(key: Key, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
    setBanner((current) => current?.tone === 'success' ? null : current);
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  }

  const currentEmail = (user?.email ?? profile?.email ?? '').trim().toLowerCase();
  const formEmail = form.email.trim().toLowerCase();
  const emailChanged = formEmail !== currentEmail;
  const pendingEmail = (user as { new_email?: string } | null)?.new_email ?? null;
  const changeSummary = [emailChanged && 'email address', form.newPassword && 'password', form.newPin && 'Security PIN'].filter(
    (item): item is string => !!item,
  );

  /** Saves personal details directly; email, password and PIN changes continue to the PIN check. */
  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (saveLock.current) return;
    saveLock.current = true;
    const wantsPassword = !!form.newPassword || !!form.confirmPassword;
    const wantsPin = !!form.newPin || !!form.confirmPin;
    const found = collectErrors<Key>({
      firstName: validateName(form.firstName, 'first name'),
      middleName: validateName(form.middleName, 'middle name', false),
      lastName: validateName(form.lastName, 'last name'),
      mobile: validateMobile(form.mobile),
      birthDate: validateBirthDate(form.birthDate),
      addressLine: validateRequiredText(form.addressLine, 'your street address', 3, 200),
      barangay: validateRequiredText(form.barangay, 'your barangay', 2, 100),
      city: validateRequiredText(form.city, 'your city or municipality', 2, 100),
      province: validateRequiredText(form.province, 'your province', 2, 100),
      postalCode: validatePostalCode(form.postalCode),
      email: validateEmail(form.email),
      newPassword: wantsPassword ? validatePassword(form.newPassword) : null,
      confirmPassword: wantsPassword && form.newPassword !== form.confirmPassword ? 'Passwords do not match.' : null,
      newPin: wantsPin ? validatePin(form.newPin, 'new PIN') : null,
      confirmPin: wantsPin && form.newPin !== form.confirmPin ? 'PINs do not match.' : null,
    });
    setErrors(found);
    if (hasErrors(found)) {
      const firstInvalid = (Object.keys(found) as Key[])[0];
      document.getElementById(firstInvalid === 'email' ? 'loginEmail' : firstInvalid)?.focus();
      saveLock.current = false;
      return;
    }

    setSaving(true);
    setBanner(null);
    try {
      const personalChanged = PERSONAL_KEYS.some((key) => form[key].trim() !== baseline[key].trim());
      if (personalChanged) {
        const personalResult = await updateProfile({
          first_name: form.firstName.trim(),
          middle_name: nullIfBlank(form.middleName),
          last_name: form.lastName.trim(),
          mobile_number: normalizeMobile(form.mobile),
          birth_date: form.birthDate,
          address_line: form.addressLine.trim(),
          barangay: form.barangay.trim(),
          city_municipality: form.city.trim(),
          province: form.province.trim(),
          postal_code: nullIfBlank(form.postalCode),
        });
        if (personalResult.error) {
          setBanner({ tone: 'error', text: `We could not save your profile. ${personalResult.error}` });
          return;
        }
      }

      if (emailChanged || wantsPassword || wantsPin) {
        // Security changes are only committed after the current 6-digit PIN is verified.
        pinCommitted.current = false;
        setBanner(personalChanged ? { tone: 'success', text: 'Profile details saved. Confirm your PIN to save your security changes.' } : null);
        setModalOpen(false);
        setPinModalOpen(true);
        return;
      }

      closeEditor();
      setBanner({ tone: 'success', text: personalChanged ? 'Profile saved.' : 'No changes to save.' });
    } catch (error) {
      setBanner({ tone: 'error', text: `Your profile could not be saved. ${getErrorMessage(error)}` });
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }

  /** Runs after the PIN check. Order: password, email, then PIN (the credential used to verify goes last). */
  async function commitSecurity(proof: SecurityCommitProof): Promise<string | null> {
    pinCommitted.current = true;
    const applied: string[] = [];
    let failure: string | null = null;
    let emailSynced = false;
    let emailRequested = false;
    try {
      if (form.newPassword) {
        const result = await updatePassword(form.newPassword);
        if (result.error) failure = `Password: ${result.error}`;
        else applied.push('password');
      }
      if (!failure && emailChanged) {
        const { data, error } = await supabase.auth.updateUser({ email: formEmail });
        if (error) {
          failure = `Email: ${getErrorMessage(error)}`;
        } else {
          emailRequested = true;
          logActivity('Login email change requested', 'security', 'A login email change was requested and needs confirmation.');
          if (data.user?.email?.toLowerCase() === formEmail) {
            const sync = await updateProfile({ email: formEmail });
            if (sync.error) failure = `Your login email changed, but the profile email could not be synchronized. ${sync.error}`;
            else emailSynced = true;
          }
        }
      }
      if (proof.pinApplied) {
        applied.push('PIN');
      } else if (!failure && form.newPin) {
        const ok = await saveSecurityPin(form.newPin, proof.currentPin);
        if (ok) {
          applied.push('PIN');
          logActivity('PIN changed', 'security', 'Six-digit Security PIN was changed.');
        } else {
          failure = 'PIN: the current PIN was not accepted, so the PIN was not changed.';
        }
      }
    } catch (error) {
      failure = getPinServiceErrorMessage(error);
    }

    // Sync AuthContext (auth user + profile) and the PIN badge so the page updates without a reload.
    const synced = await refreshAccount();
    pinStatus.reload();

    const notices: string[] = [];
    if (applied.includes('password')) notices.push('Password updated.');
    if (applied.includes('PIN')) notices.push('Security PIN updated.');
    if (emailRequested) {
      notices.push(
        emailSynced
          ? `Login email updated to ${formEmail}.`
          : `Check your new Gmail inbox (${formEmail}) and open the confirmation link. If Secure email change is enabled, also confirm from your old inbox. Your login email changes after you confirm.`,
      );
    }
    if (synced.error) notices.push(`Your screen could not be refreshed automatically. ${synced.error}`);

    if (failure) {
      // Keep the editor open with the unsaved fields so the person can fix the problem and retry.
      setForm((current) => ({
        ...current,
        email: emailRequested ? (emailSynced ? formEmail : currentEmail) : current.email,
        newPassword: applied.includes('password') ? '' : current.newPassword,
        confirmPassword: applied.includes('password') ? '' : current.confirmPassword,
        newPin: applied.includes('PIN') ? '' : current.newPin,
        confirmPin: applied.includes('PIN') ? '' : current.confirmPin,
      }));
      setModalOpen(true);
      setBanner({ tone: 'error', text: `${notices.length ? `${notices.join(' ')} ` : ''}Some changes were not saved. ${failure}` });
    } else {
      closeEditor();
      setBanner({ tone: 'success', text: notices.join(' ') });
    }
    return null;
  }

  function closePinModal() {
    setPinModalOpen(false);
    // Cancelled before verifying: go back to the editor with everything the person typed.
    if (!pinCommitted.current) setModalOpen(true);
  }

  async function handleAvatarUpload(file: File) {
    if (!user || avatarLock.current) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setBanner({ tone: 'error', text: 'Choose a JPEG, PNG or WebP image.' });
      setAvatarFileKey((key) => key + 1);
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setBanner({ tone: 'error', text: 'Choose an image smaller than 2 MB.' });
      setAvatarFileKey((key) => key + 1);
      return;
    }

    avatarLock.current = true;
    setAvatarSaving(true);
    setBanner(null);
    setAvatarPreview(URL.createObjectURL(file));
    const extension = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `${user.id}/${crypto.randomUUID()}-${sanitizeFileName(`avatar.${extension}`)}`;
    try {
      const upload = await supabase.storage.from(STORAGE_BUCKETS.profileAvatars).upload(path, file, {
        contentType: file.type,
        upsert: false,
      });
      if (upload.error) throw upload.error;

      const result = await updateProfile({ avatar_path: path });
      if (result.error) {
        const cleanup = await supabase.storage.from(STORAGE_BUCKETS.profileAvatars).remove([path]);
        setBanner({
          tone: 'error',
          text: cleanup.error
            ? `${result.error} The newly uploaded picture could not be removed.`
            : result.error,
        });
        return;
      }

      const oldPath = profile?.avatar_path;
      if (oldPath) {
        const cleanup = await supabase.storage.from(STORAGE_BUCKETS.profileAvatars).remove([oldPath]);
        if (cleanup.error) {
          setBanner({ tone: 'error', text: `Profile picture updated, but the previous file could not be removed. ${cleanup.error.message}` });
          return;
        }
      }
      setBanner({ tone: 'success', text: 'Profile picture updated.' });
    } catch (error) {
      setBanner({ tone: 'error', text: getErrorMessage(error) });
    } finally {
      avatarLock.current = false;
      setAvatarSaving(false);
      setAvatarPreview(null);
      setAvatarFileKey((key) => key + 1);
    }
  }

  async function handleAvatarRemove() {
    const path = profile?.avatar_path;
    if (!path || avatarLock.current) return;
    avatarLock.current = true;
    setAvatarSaving(true);
    setBanner(null);
    try {
      const result = await updateProfile({ avatar_path: null });
      if (result.error) {
        setBanner({ tone: 'error', text: `We could not remove your profile picture. ${result.error}` });
        return;
      }
      const cleanup = await supabase.storage.from(STORAGE_BUCKETS.profileAvatars).remove([path]);
      setBanner(cleanup.error
        ? { tone: 'error', text: `Your profile picture was removed, but its file could not be deleted. ${cleanup.error.message}` }
        : { tone: 'success', text: 'Profile picture removed.' });
    } catch (error) {
      setBanner({ tone: 'error', text: `We could not remove your profile picture. ${getErrorMessage(error)}` });
    } finally {
      avatarLock.current = false;
      setAvatarSaving(false);
    }
  }

  async function handlePinSave(event: FormEvent) {
    event.preventDefault();
    if (pinSaveLock.current) return;
    pinSaveLock.current = true;
    setPinError(null);
    setPinMessage(null);
    if (!/^\d{6}$/.test(pinFields.next)) {
      setPinError('Enter exactly six digits for your new PIN.');
      pinSaveLock.current = false;
      return;
    }
    if (pinFields.next !== pinFields.confirm) {
      setPinError('The PIN confirmation does not match.');
      pinSaveLock.current = false;
      return;
    }
    if (pinStatus.data && !/^\d{6}$/.test(pinFields.current)) {
      setPinError('Enter your current six-digit PIN to change it.');
      pinSaveLock.current = false;
      return;
    }
    setPinSaving(true);
    try {
      const { data, error } = await supabase.rpc('set_borrower_pin', {
        p_new_pin: pinFields.next,
        p_current_pin: pinStatus.data ? pinFields.current : null,
      });
      if (error) {
        setPinMessage({ tone: 'error', text: getPinServiceErrorMessage(error) });
      } else if (!data) {
        setPinMessage({ tone: 'error', text: 'The current PIN is incorrect or temporarily locked. Try again later.' });
      } else {
        setPinFields({ current: '', next: '', confirm: '' });
        setPinMessage({ tone: 'success', text: 'Your six-digit PIN is ready to verify payment submissions.' });
        pinStatus.reload();
      }
    } catch (error) {
      setPinMessage({ tone: 'error', text: getPinServiceErrorMessage(error) });
    } finally {
      pinSaveLock.current = false;
      setPinSaving(false);
    }
  }

  async function handlePinVerify(event: FormEvent) {
    event.preventDefault();
    if (pinVerifyLock.current) return;
    pinVerifyLock.current = true;
    setVerifyMessage(null);
    if (!/^\d{6}$/.test(verifyPin)) {
      setVerifyMessage({ tone: 'error', text: 'Enter exactly six digits.' });
      pinVerifyLock.current = false;
      return;
    }
    setVerifySaving(true);
    try {
      const { data, error } = await supabase.rpc('verify_borrower_pin', { p_pin: verifyPin });
      setVerifyPin('');
      setVerifyMessage(error
        ? { tone: 'error', text: getPinServiceErrorMessage(error) }
        : data
          ? { tone: 'success', text: 'PIN verified.' }
          : { tone: 'error', text: 'PIN is incorrect or temporarily locked. Try again later.' });
      if (!error && data) logActivity('PIN verified', 'security', 'Six-digit payment PIN verified successfully.');
    } catch (error) {
      setVerifyPin('');
      setVerifyMessage({ tone: 'error', text: getPinServiceErrorMessage(error) });
    } finally {
      pinVerifyLock.current = false;
      setVerifySaving(false);
    }
  }

  const displayName = [profile?.first_name, profile?.middle_name, profile?.last_name].filter(Boolean).join(' ') || user?.email || 'Your account';
  const savedFullName = [profile?.first_name, profile?.middle_name, profile?.last_name].filter(Boolean).join(' ');
  const metadata = [
    user?.email ?? profile?.email,
    profile?.mobile_number || [profile?.city_municipality, profile?.province].filter(Boolean).join(', '),
  ].filter(Boolean).join(' · ');
  const pinLabel = pinStatus.loading
    ? 'Checking'
    : pinStatus.error
      ? 'Unavailable'
      : pinStatus.data
        ? 'Configured'
        : 'Not configured';
  const sessionLabel = sessionWarning
    ? 'Needs attention'
    : sessionStatus === 'active'
      ? 'Protected'
      : sessionStatus === 'checking'
        ? 'Checking'
        : 'Signed out';

  return (
    <div className="min-w-0 space-y-4 overflow-x-hidden">
      {profileError && (
        <Alert tone="error" title="Profile data could not be synchronized">
          <p>{profileError}</p>
          <Button type="button" variant="secondary" className="mt-3" onClick={() => void refreshProfile()}>Try again</Button>
        </Alert>
      )}
      {banner && <Alert tone={banner.tone}>{banner.text}</Alert>}
      {pendingEmail && (
        <Alert tone="info" title="Email change waiting for confirmation">
          Open the confirmation link sent to <span className="break-all font-semibold">{pendingEmail}</span> (and your old inbox if Secure email change is on).
        </Alert>
      )}
      <section className="flex min-w-0 flex-col gap-4 rounded-2xl border border-line bg-surface p-4 shadow-card sm:flex-row sm:items-center sm:p-5">
        <div className="relative h-20 w-20 shrink-0 self-start sm:self-center">
          <ProfileAvatar
            name={displayName}
            path={profile?.avatar_path}
            preview={avatarPreview}
            className="h-20 w-20 text-xl"
          />
          <label className="absolute inset-0 flex cursor-pointer items-center justify-center rounded-full bg-ink/0 text-transparent transition hover:bg-ink/45 hover:text-white focus-within:ring-2 focus-within:ring-crop" title="Change profile photo">
            {avatarSaving ? <Spinner className="h-5 w-5 text-white" /> : <Icon name="edit" className="h-5 w-5" />}
            <input
              key={avatarFileKey}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              aria-label="Change profile photo"
              disabled={avatarSaving}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void handleAvatarUpload(file);
              }}
            />
          </label>
          {profile?.avatar_path && (
            <button
              type="button"
              aria-label="Remove profile photo"
              title="Remove profile photo"
              disabled={avatarSaving}
              onClick={() => void handleAvatarRemove()}
              className="absolute -bottom-2 -right-2 inline-flex h-11 w-11 items-center justify-center rounded-full border-2 border-surface bg-white text-ink-muted shadow-sm transition hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
            >
              <Icon name="trash" className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <Display as="h1" className="break-words text-xl sm:text-2xl">{displayName}</Display>
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <p className="min-w-0 break-all text-sm text-ink-muted">{metadata || 'Contact details not added'}</p>
            {profile?.role && <Badge tone="green">{ROLE_LABELS[profile.role]}</Badge>}
          </div>
        </div>
        <Button variant="secondary" className="shrink-0 self-stretch sm:self-center" onClick={() => openEditor()}>
          <Icon name="edit" className="h-4 w-4" />
          Edit
        </Button>
      </section>

      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <Card className="!p-4 sm:!p-5">
          <Display as="h2" className="text-lg">Account &amp; role</Display>
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            {profile?.role && (
              <div>
                <dt className="text-xs font-medium text-ink-muted">Role / access level</dt>
                <dd className="mt-1 font-semibold text-forest">{ROLE_LABELS[profile.role]}</dd>
              </div>
            )}
            {profile && (
              <div>
                <dt className="text-xs font-medium text-ink-muted">Account status</dt>
                <dd className="mt-1"><Badge tone={profile.is_active ? 'green' : 'red'}>{profile.is_active ? 'Active' : 'Inactive'}</Badge></dd>
              </div>
            )}
            {profile?.created_at && (
              <div>
                <dt className="text-xs font-medium text-ink-muted">Account created</dt>
                <dd className="mt-1 tabular-nums text-ink">{formatDate(profile.created_at)}</dd>
              </div>
            )}
            {profile?.updated_at && (
              <div>
                <dt className="text-xs font-medium text-ink-muted">Last updated</dt>
                <dd className="mt-1 tabular-nums text-ink">{formatDate(profile.updated_at)}</dd>
              </div>
            )}
          </dl>
        </Card>

        <Card className="!p-4 sm:!p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <Display as="h2" className="text-lg">Security &amp; PIN status</Display>
              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                <div>
                  <dt className="text-xs font-medium text-ink-muted">6-digit Security PIN</dt>
                  <dd className="mt-1">
                    <Badge tone={pinStatus.error ? 'red' : pinStatus.data ? 'green' : 'amber'}>{pinLabel}</Badge>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-ink-muted">Session security</dt>
                  <dd className="mt-1">
                    <Badge tone={sessionWarning ? 'amber' : sessionStatus === 'active' ? 'green' : 'gray'}>{sessionLabel}</Badge>
                  </dd>
                </div>
              </dl>
              {sessionWarning && <p className="mt-3 text-xs text-ink-muted">{sessionWarning}</p>}
            </div>
            <Button
              variant="secondary"
              className="shrink-0"
              aria-expanded={pinControlsOpen}
              aria-controls={pinControlsOpen ? 'profile-pin-controls' : undefined}
              onClick={() => setPinControlsOpen((open) => !open)}
            >
              <Icon name={pinControlsOpen ? 'x' : 'shield'} className="h-4 w-4" />
              {pinControlsOpen ? 'Hide PIN & Security' : 'Manage PIN & Security'}
            </Button>
          </div>
          {pinControlsOpen && (
            <section id="profile-pin-controls" className="mt-5 border-t border-line pt-5">
              <div className="mb-3">
                <p className="text-xs font-bold tracking-[0.12em] text-forest">SIX-DIGIT SECURITY PIN</p>
                <p className="mt-1 text-sm text-ink-muted">Used for secure payment submissions. Five failed attempts temporarily lock verification for 15 minutes.</p>
              </div>
              {pinStatus.error && (
                <Alert tone="error" title="PIN settings unavailable" className="mb-3">
                  {getPinServiceErrorMessage(pinStatus.error)}{' '}
                  <button type="button" disabled={pinStatus.loading} className="inline-flex min-h-11 items-center font-semibold underline disabled:opacity-60" onClick={pinStatus.reload}>
                    {pinStatus.loading ? 'Checking…' : 'Try again'}
                  </button>
                </Alert>
              )}
              {pinMessage && <Alert tone={pinMessage.tone} className="mb-3">{pinMessage.text}</Alert>}
              {pinError && <Alert tone="error" className="mb-3">{pinError}</Alert>}
              <form onSubmit={handlePinSave} noValidate className="space-y-4">
                {pinStatus.data && (
                  <Field label="CURRENT PIN" htmlFor="currentPin" required>
                    <TextInput id="currentPin" type="password" inputMode="numeric" autoComplete="off" maxLength={6} pattern="[0-9]{6}" value={pinFields.current} onChange={(event) => setPinFields((fields) => ({ ...fields, current: event.target.value.replace(/\D/g, '').slice(0, 6) }))} />
                  </Field>
                )}
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={pinStatus.data ? 'NEW PIN' : 'CREATE PIN'} htmlFor="newPin" required>
                    <TextInput id="newPin" type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} pattern="[0-9]{6}" value={pinFields.next} onChange={(event) => setPinFields((fields) => ({ ...fields, next: event.target.value.replace(/\D/g, '').slice(0, 6) }))} />
                  </Field>
                  <Field label="CONFIRM PIN" htmlFor="confirmPin" required>
                    <TextInput id="confirmPin" type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} pattern="[0-9]{6}" value={pinFields.confirm} onChange={(event) => setPinFields((fields) => ({ ...fields, confirm: event.target.value.replace(/\D/g, '').slice(0, 6) }))} />
                  </Field>
                </div>
                <Button type="submit" variant="secondary" loading={pinSaving} disabled={pinStatus.loading || !!pinStatus.error}>
                  {pinStatus.data ? 'Change PIN' : 'Set up PIN'}
                </Button>
              </form>
              {pinStatus.data && (
                <form onSubmit={handlePinVerify} noValidate className="mt-5 space-y-3 border-t border-line pt-4">
                  <p className="text-sm font-semibold text-ink">Verify payment PIN</p>
                  {verifyMessage && <Alert tone={verifyMessage.tone}>{verifyMessage.text}</Alert>}
                  <div className="flex flex-wrap items-end gap-3">
                    <Field label="SIX-DIGIT PIN" htmlFor="verifyPin" required className="w-full max-w-xs">
                      <TextInput id="verifyPin" type="password" inputMode="numeric" autoComplete="off" maxLength={6} pattern="[0-9]{6}" value={verifyPin} onChange={(event) => setVerifyPin(event.target.value.replace(/\D/g, '').slice(0, 6))} />
                    </Field>
                    <Button type="submit" variant="secondary" loading={verifySaving}>Verify PIN</Button>
                  </div>
                </form>
              )}
            </section>
          )}
        </Card>
      </div>

      <Card className="min-w-0 !p-4 sm:!p-5">
        <Display as="h2" className="text-lg">Account information</Display>
        <dl className="mt-4 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            { label: 'Full Name', value: savedFullName },
            { label: 'First Name', value: profile?.first_name },
            { label: 'Middle Name', value: profile?.middle_name },
            { label: 'Last Name', value: profile?.last_name },
            { label: 'Login Email / Gmail', value: user?.email ?? profile?.email },
            { label: 'Phone Number', value: profile?.mobile_number },
            { label: 'Birth Date', value: profile?.birth_date ? formatDate(profile.birth_date) : null },
            { label: 'Street / House / Lot', value: profile?.address_line },
            { label: 'Barangay', value: profile?.barangay },
            { label: 'City / Municipality', value: profile?.city_municipality },
            { label: 'Province', value: profile?.province },
            { label: 'Postal Code', value: profile?.postal_code },
          ].map(({ label, value }) => (
            <div key={label} className="min-w-0 rounded-xl border border-line/80 bg-canvas/60 p-3">
              <dt className="text-xs font-medium text-ink-muted">{label}</dt>
              <dd className="mt-1 break-words text-sm text-ink">{displayOrDash(value)}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Modal open={modalOpen} onClose={closeEditor} title="Edit profile" className="max-w-3xl">
        <div className="mb-5 flex items-center justify-between gap-3 border-b border-line pb-4">
          <div>
            <Display as="h2" className="text-xl">Edit profile</Display>
            <p className="mt-1 text-sm text-ink-muted">Update your AniYaman contact and sign-in details.</p>
          </div>
          <button type="button" aria-label="Close edit profile" onClick={closeEditor} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-forest-soft hover:text-forest">
            <Icon name="x" className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} noValidate className="space-y-5">
          <section>
            <p className="mb-3 text-xs font-bold tracking-[0.12em] text-forest">PERSONAL INFORMATION</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="FIRST NAME" htmlFor="firstName" error={errors.firstName} required>
                <TextInput id="firstName" autoComplete="given-name" value={form.firstName} onChange={(event) => changeField('firstName', event.target.value)} />
              </Field>
              <Field label="LAST NAME" htmlFor="lastName" error={errors.lastName} required>
                <TextInput id="lastName" autoComplete="family-name" value={form.lastName} onChange={(event) => changeField('lastName', event.target.value)} />
              </Field>
              <Field label="MIDDLE NAME" htmlFor="middleName" error={errors.middleName}>
                <TextInput id="middleName" autoComplete="additional-name" value={form.middleName} onChange={(event) => changeField('middleName', event.target.value)} />
              </Field>
              <Field label="PHONE NUMBER" htmlFor="mobile" error={errors.mobile} required>
                <TextInput id="mobile" className="tabular-nums" type="tel" autoComplete="tel" value={form.mobile} onChange={(event) => changeField('mobile', event.target.value)} />
              </Field>
              <Field label="BIRTH DATE" htmlFor="birthDate" error={errors.birthDate} required>
                <TextInput id="birthDate" className="h-11 min-w-0 w-full max-w-full tabular-nums" type="date" max={phToday()} value={form.birthDate} onChange={(event) => changeField('birthDate', event.target.value)} />
              </Field>
              <Field label="STREET / HOUSE / LOT" htmlFor="addressLine" error={errors.addressLine} required>
                <TextInput id="addressLine" autoComplete="address-line1" value={form.addressLine} onChange={(event) => changeField('addressLine', event.target.value)} />
              </Field>
              <Field label="BARANGAY" htmlFor="barangay" error={errors.barangay} required>
                <TextInput id="barangay" value={form.barangay} onChange={(event) => changeField('barangay', event.target.value)} />
              </Field>
              <Field label="CITY / MUNICIPALITY" htmlFor="city" error={errors.city} required>
                <TextInput id="city" autoComplete="address-level2" value={form.city} onChange={(event) => changeField('city', event.target.value)} />
              </Field>
              <Field label="PROVINCE" htmlFor="province" error={errors.province} required>
                <TextInput id="province" autoComplete="address-level1" value={form.province} onChange={(event) => changeField('province', event.target.value)} />
              </Field>
              <Field label="POSTAL CODE" htmlFor="postalCode" error={errors.postalCode}>
                <TextInput id="postalCode" className="tabular-nums" inputMode="numeric" autoComplete="postal-code" maxLength={4} value={form.postalCode} onChange={(event) => changeField('postalCode', event.target.value)} />
              </Field>
            </div>
          </section>

          <section className="border-t border-line pt-5">
            <p className="mb-1 text-xs font-bold tracking-[0.12em] text-forest">LOGIN &amp; SECURITY</p>
            <p className="mb-3 text-xs text-ink-muted">Changing your email, password or PIN asks for your current 6-digit PIN before saving.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="LOGIN EMAIL (GMAIL)" htmlFor="loginEmail" error={errors.email} required className="sm:col-span-2">
                <TextInput id="loginEmail" type="email" autoComplete="email" value={form.email} onChange={(event) => changeField('email', event.target.value)} />
                <p className="mt-1 text-xs text-ink-muted">Changing your email may require confirming the new address from your inbox.</p>
              </Field>
              <Field label="NEW PASSWORD" htmlFor="newPassword" error={errors.newPassword} hint="Leave blank to keep your current password. Use at least 8 characters with a letter and a number.">
                <div className="relative">
                  <TextInput id="newPassword" className="pr-12" type={showNewPassword ? 'text' : 'password'} autoComplete="new-password" value={form.newPassword} onChange={(event) => changeField('newPassword', event.target.value)} />
                  <button type="button" aria-label={showNewPassword ? 'Hide new password' : 'Show new password'} onClick={() => setShowNewPassword((shown) => !shown)} className="absolute inset-y-0 right-0 inline-flex w-11 items-center justify-center text-ink-muted hover:text-forest">
                    <Icon name={showNewPassword ? 'eyeOff' : 'eye'} className="h-4 w-4" />
                  </button>
                </div>
              </Field>
              <Field label="CONFIRM PASSWORD" htmlFor="confirmPassword" error={errors.confirmPassword}>
                <div className="relative">
                  <TextInput id="confirmPassword" className="pr-12" type={showConfirmPassword ? 'text' : 'password'} autoComplete="new-password" value={form.confirmPassword} onChange={(event) => changeField('confirmPassword', event.target.value)} />
                  <button type="button" aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'} onClick={() => setShowConfirmPassword((shown) => !shown)} className="absolute inset-y-0 right-0 inline-flex w-11 items-center justify-center text-ink-muted hover:text-forest">
                    <Icon name={showConfirmPassword ? 'eyeOff' : 'eye'} className="h-4 w-4" />
                  </button>
                </div>
              </Field>
              <Field label="NEW 6-DIGIT PIN" htmlFor="newPinField" error={errors.newPin} hint="Leave blank to keep your current PIN.">
                <TextInput id="newPinField" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="new-password" maxLength={6} className="tabular-nums tracking-[0.3em]" value={form.newPin} onChange={(event) => changeField('newPin', digitsOnly(event.target.value))} />
              </Field>
              <Field label="CONFIRM NEW PIN" htmlFor="confirmPinField" error={errors.confirmPin}>
                <TextInput id="confirmPinField" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="new-password" maxLength={6} className="tabular-nums tracking-[0.3em]" value={form.confirmPin} onChange={(event) => changeField('confirmPin', digitsOnly(event.target.value))} />
              </Field>
            </div>
          </section>

          <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
            <Button type="button" variant="secondary" className="flex-1 sm:flex-none" onClick={closeEditor}>Cancel</Button>
            <Button type="submit" className="flex-1 sm:flex-none" loading={saving}><Icon name="check" className="h-4 w-4" />Save Changes</Button>
          </div>
        </form>

      </Modal>

      <SecurityPinModal
        open={pinModalOpen}
        onClose={closePinModal}
        email={user?.email ?? profile?.email ?? ''}
        newPin={form.newPin}
        summary={changeSummary}
        onVerified={commitSecurity}
      />
    </div>
  );
}
