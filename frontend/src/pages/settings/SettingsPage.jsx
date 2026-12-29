import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { Plus, Trash2 } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import TextField from '../../components/ui/TextField';
import PasswordField from '../../components/ui/PasswordField';
import SelectField from '../../components/ui/SelectField';
import Button from '../../components/ui/Button';
import Alert from '../../components/ui/Alert';
import Badge from '../../components/ui/Badge';
import Modal from '../../components/ui/Modal';
import Spinner from '../../components/ui/Spinner';
import { Loading, LoadError, Card } from '../../components/ui/LoadState';
import {
  getBusiness, updateBusiness, listTeam, inviteMember, updateMember, removeMember, updateMyProfile, changePassword,
} from '../../api/settings';
import { toApiError, fieldErrorsFrom } from '../../api/client';
import { useApiData } from '../../hooks/useApiData';
import { useAuth } from '../../auth/useAuth';
import { isDemoUser } from '../../config/demo';
import { validateReset, normalizeGstin } from '../../auth/validation';
import { formatDateTime } from '../../utils/format';

/** Small hook: busy flag + banner + field errors for one form section. */
function useSection() {
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState(null);
  const [errors, setErrors] = useState({});
  async function run(fn, success) {
    setBusy(true);
    setBanner(null);
    setErrors({});
    try {
      const r = await fn();
      if (success) setBanner({ type: 'success', message: success });
      return r;
    } catch (err) {
      const apiError = toApiError(err);
      setErrors(fieldErrorsFrom(apiError));
      setBanner({ type: 'error', message: apiError.message });
      return null;
    } finally {
      setBusy(false);
    }
  }
  return { busy, banner, errors, setErrors, setBanner, run };
}

function Toggle({ id, label, description, checked, onChange, disabled }) {
  return (
    <div className="flex items-start gap-3">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} disabled={disabled} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500" aria-describedby={description ? `${id}-desc` : undefined} />
      <div>
        <label htmlFor={id} className="text-sm font-medium text-slate-800">{label}</label>
        {description && <p id={`${id}-desc`} className="text-xs text-slate-500">{description}</p>}
      </div>
    </div>
  );
}

/**
 * Settings: business profile, GST filing reminders, reminder emails & retention, my account,
 * password, team. Backend: GET/PUT /api/business/profile, /api/business/team…, /api/auth/profile,
 * /api/auth/change-password. Owner-only sections are read-only for accountants (the backend enforces it too).
 */
export default function SettingsPage() {
  const { user } = useAuth();
  const location = useLocation();
  const business = useApiData((signal) => getBusiness({ signal }), []);
  const isDemo = isDemoUser(user); // shared account: the backend refuses these changes too
  const isOwner = user?.role === 'owner' && !isDemo;

  useEffect(() => {
    if (business.data && location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView?.({ block: 'start' });
  }, [business.data, location.hash]);

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Business profile, GST filing reminders, your account and your team." />
      {isDemo && <Alert type="info">This is a shared demo account, so its settings, password and team cannot be changed.</Alert>}
      {!isOwner && !isDemo && <Alert type="info">You are signed in as an accountant. Business settings and the team can only be changed by an owner.</Alert>}
      {business.loading && !business.data && <Loading label="Loading settings…" />}
      {business.error && !business.data && <LoadError error={business.error} onRetry={business.reload} title="Could not load settings" />}
      {business.data && (
        <>
          <BusinessSection profile={business.data} canEdit={isOwner} onSaved={business.setData} />
          <GstFilingSection profile={business.data} canEdit={isOwner} onSaved={business.setData} />
          <RemindersSection profile={business.data} canEdit={isOwner} onSaved={business.setData} />
        </>
      )}
      {!isDemo && <AccountSection />}
      {!isDemo && <PasswordSection />}
      <TeamSection canManage={isOwner} />
    </div>
  );
}

const BUSINESS_FIELDS = [['name', 'Business name'], ['legalName', 'Legal name'], ['gstin', 'GSTIN'], ['address', 'Address'], ['phone', 'Phone'], ['email', 'Email']];

function BusinessSection({ profile, canEdit, onSaved }) {
  const { updateUser } = useAuth();
  const s = useSection();
  const initial = () => Object.fromEntries(BUSINESS_FIELDS.map(([k]) => [k, profile[k] || '']));
  const [form, setForm] = useState(initial);
  useEffect(() => setForm(initial()), [profile]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = BUSINESS_FIELDS.some(([k]) => form[k] !== (profile[k] || ''));

  async function save(e) {
    e.preventDefault();
    const body = {};
    for (const [k] of BUSINESS_FIELDS) if (form[k] !== (profile[k] || '')) body[k] = k === 'gstin' ? normalizeGstin(form[k]) : form[k].trim();
    if ('name' in body && body.name.length < 2) {
      s.setErrors({ name: 'Business name must be at least 2 characters' });
      return;
    }
    const updated = await s.run(() => updateBusiness(body), 'Business profile saved.');
    if (updated) {
      onSaved(updated);
      updateUser({ business: { name: updated.name, gstin: updated.gstin } });
    }
  }

  return (
    <Card title="Business profile">
      <form noValidate onSubmit={save} className="space-y-4">
        {s.banner && <Alert type={s.banner.type}>{s.banner.message}</Alert>}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {BUSINESS_FIELDS.map(([k, label]) => (
            <TextField key={k} id={`biz-${k}`} label={label} value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} error={s.errors[k]} disabled={!canEdit || s.busy}
              hint={k === 'gstin' ? 'Used to check that invoices are addressed to you, and for GST filing reminders.' : undefined} />
          ))}
        </div>
        {canEdit && <Button type="submit" disabled={!dirty || s.busy}>{s.busy ? <><Spinner /> Saving…</> : 'Save profile'}</Button>}
      </form>
    </Card>
  );
}

function GstFilingSection({ profile, canEdit, onSaved }) {
  const s = useSection();
  const g = profile.settings.gstFiling;
  const initial = () => ({ enabled: g.enabled, remindDaysBefore: String(g.remindDaysBefore), returns: g.returns.map((r) => ({ ...r, dayOfMonth: String(r.dayOfMonth) })) });
  const [form, setForm] = useState(initial);
  useEffect(() => setForm(initial()), [profile]); // eslint-disable-line react-hooks/exhaustive-deps
  const setReturn = (i, k, v) => setForm((f) => ({ ...f, returns: f.returns.map((r, n) => (n === i ? { ...r, [k]: v } : r)) }));

  async function save(e, { reset = false } = {}) {
    e?.preventDefault();
    const errors = {};
    const days = Number(form.remindDaysBefore);
    if (!Number.isInteger(days) || days < 0 || days > 15) errors.remindDaysBefore = 'Between 0 and 15 days';
    const returns = form.returns.map((r, i) => {
      const day = Number(r.dayOfMonth);
      if (!r.code.trim()) errors[`returns.${i}.code`] = 'Required';
      if (!Number.isInteger(day) || day < 1 || day > 31) errors[`returns.${i}.dayOfMonth`] = '1 to 31';
      return { code: r.code.trim(), label: (r.label || '').trim() || r.code.trim(), dayOfMonth: day, enabled: r.enabled };
    });
    if (!reset && Object.keys(errors).length) {
      s.setErrors(errors);
      return;
    }
    const gstFiling = reset ? { returns: [] } : { enabled: form.enabled, remindDaysBefore: days, returns };
    const updated = await s.run(() => updateBusiness({ settings: { gstFiling } }), reset ? 'Back to the default due days.' : 'GST filing reminders saved.');
    if (updated) onSaved(updated);
  }

  return (
    <Card title="GST filing reminders">
      <form id="gst-filing" noValidate onSubmit={save} className="scroll-mt-24 space-y-4">
        <Alert type="info">
          These are reminders only. The app never files returns. Due dates depend on government notifications and your filing scheme
          (monthly or QRMP), so always <strong>confirm on the GST portal</strong>.
        </Alert>
        {s.banner && <Alert type={s.banner.type}>{s.banner.message}</Alert>}
        <Toggle id="gst-enabled" label="Show filing reminders" description="On the dashboard, and as notifications (only when your GSTIN is set)." checked={form.enabled} onChange={(v) => setForm((f) => ({ ...f, enabled: v }))} disabled={!canEdit || s.busy} />
        <TextField id="gst-days" label="Remind me this many days before" inputMode="numeric" className="max-w-xs" value={form.remindDaysBefore} onChange={(e) => setForm((f) => ({ ...f, remindDaysBefore: e.target.value }))} error={s.errors.remindDaysBefore} disabled={!canEdit || s.busy} />
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium text-slate-800">Returns and due day of the month {g.usingDefaults && <Badge className="ml-2">Default dates</Badge>}</legend>
          {form.returns.map((r, i) => (
            <div key={i} className="grid grid-cols-2 items-end gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-[8rem_1fr_7rem_auto_auto]">
              <TextField id={`gst-r${i}-code`} label="Return" value={r.code} maxLength={20} onChange={(e) => setReturn(i, 'code', e.target.value)} error={s.errors[`returns.${i}.code`]} disabled={!canEdit || s.busy} />
              <TextField id={`gst-r${i}-label`} label="Description" value={r.label || ''} maxLength={80} onChange={(e) => setReturn(i, 'label', e.target.value)} disabled={!canEdit || s.busy} />
              <TextField id={`gst-r${i}-day`} label="Due day" inputMode="numeric" value={r.dayOfMonth} onChange={(e) => setReturn(i, 'dayOfMonth', e.target.value)} error={s.errors[`returns.${i}.dayOfMonth`]} disabled={!canEdit || s.busy} />
              <div className="pb-2.5"><Toggle id={`gst-r${i}-on`} label="On" checked={r.enabled} onChange={(v) => setReturn(i, 'enabled', v)} disabled={!canEdit || s.busy} /></div>
              {canEdit && (
                <Button variant="ghost" size="sm" className="mb-1" aria-label={`Remove ${r.code || `return ${i + 1}`}`} onClick={() => setForm((f) => ({ ...f, returns: f.returns.filter((_, n) => n !== i) }))} disabled={s.busy}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
            </div>
          ))}
          {canEdit && form.returns.length < 10 && (
            <Button variant="secondary" size="sm" onClick={() => setForm((f) => ({ ...f, returns: [...f.returns, { code: '', label: '', dayOfMonth: '20', enabled: true }] }))} disabled={s.busy}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Add return
            </Button>
          )}
        </fieldset>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={s.busy}>{s.busy ? <><Spinner /> Saving…</> : 'Save reminders'}</Button>
            {!g.usingDefaults && <Button variant="ghost" onClick={() => save(null, { reset: true })} disabled={s.busy}>Reset to default dates</Button>}
          </div>
        )}
      </form>
    </Card>
  );
}

function RemindersSection({ profile, canEdit, onSaved }) {
  const s = useSection();
  const st = profile.settings;
  const [emails, setEmails] = useState(st.reminderEmailsEnabled);
  const [retention, setRetention] = useState(st.documentRetentionDays == null ? '' : String(st.documentRetentionDays));
  useEffect(() => {
    setEmails(st.reminderEmailsEnabled);
    setRetention(st.documentRetentionDays == null ? '' : String(st.documentRetentionDays));
  }, [st]);

  async function save(e) {
    e.preventDefault();
    const days = retention.trim() === '' ? null : Number(retention);
    if (days !== null && (!Number.isInteger(days) || days < 30 || days > 3650)) {
      s.setErrors({ retention: 'Between 30 and 3650 days, or empty to keep forever' });
      return;
    }
    const updated = await s.run(() => updateBusiness({ settings: { reminderEmailsEnabled: emails, documentRetentionDays: days } }), 'Saved.');
    if (updated) onSaved(updated);
  }

  return (
    <Card title="Email reminders and document storage">
      <form noValidate onSubmit={save} className="space-y-4">
        {s.banner && <Alert type={s.banner.type}>{s.banner.message}</Alert>}
        <Toggle id="biz-emails" label="Send reminder emails for this business" description="Payment and GST filing reminders by email. Each person must also turn on email reminders in “My account”. Needs email (SMTP) set up on the server." checked={emails} onChange={setEmails} disabled={!canEdit || s.busy} />
        <TextField id="biz-retention" label="Delete original files after (days)" inputMode="numeric" className="max-w-xs" value={retention} onChange={(e) => setRetention(e.target.value)} error={s.errors.retention} disabled={!canEdit || s.busy} hint="Empty = keep forever. The extracted invoice details are always kept." />
        {canEdit && <Button type="submit" disabled={s.busy}>{s.busy ? <><Spinner /> Saving…</> : 'Save'}</Button>}
      </form>
    </Card>
  );
}

function AccountSection() {
  const { user, updateUser } = useAuth();
  const s = useSection();
  const [name, setName] = useState(user?.name || '');
  const [emailReminders, setEmailReminders] = useState(Boolean(user?.notificationPrefs?.emailReminders));

  async function save(e) {
    e.preventDefault();
    if (!name.trim()) {
      s.setErrors({ name: 'Your name is required' });
      return;
    }
    const res = await s.run(() => updateMyProfile({ name: name.trim(), notificationPrefs: { emailReminders } }), 'Your account was updated.');
    if (res?.user) updateUser({ user: res.user });
  }

  return (
    <Card title="My account">
      <form noValidate onSubmit={save} className="space-y-4">
        {s.banner && <Alert type={s.banner.type}>{s.banner.message}</Alert>}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField id="me-name" label="Your name" value={name} onChange={(e) => setName(e.target.value)} error={s.errors.name} disabled={s.busy} />
          <TextField id="me-email" label="Email" value={user?.email || ''} disabled hint="Your sign-in email cannot be changed here." />
        </div>
        <Toggle id="me-reminders" label="Email me reminders" description="Only sent if the business has reminder emails turned on." checked={emailReminders} onChange={setEmailReminders} disabled={s.busy} />
        <Button type="submit" disabled={s.busy}>{s.busy ? <><Spinner /> Saving…</> : 'Save'}</Button>
      </form>
    </Card>
  );
}

function PasswordSection() {
  const { replaceSession } = useAuth();
  const s = useSection();
  const [v, setV] = useState({ currentPassword: '', password: '', confirmPassword: '' });
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));

  async function save(e) {
    e.preventDefault();
    const errors = validateReset(v);
    if (!v.currentPassword) errors.currentPassword = 'Enter your current password';
    if (Object.keys(errors).length) {
      s.setErrors(errors);
      return;
    }
    const session = await s.run(() => changePassword({ currentPassword: v.currentPassword, newPassword: v.password }), 'Password changed. You were signed out on your other devices.');
    if (session?.token) {
      replaceSession(session); // the old token was revoked; keep THIS tab signed in
      setV({ currentPassword: '', password: '', confirmPassword: '' });
    }
  }

  return (
    <Card title="Change password">
      <form noValidate onSubmit={save} className="max-w-md space-y-4">
        {s.banner && <Alert type={s.banner.type}>{s.banner.message}</Alert>}
        <PasswordField id="pw-current" label="Current password" autoComplete="current-password" value={v.currentPassword} onChange={set('currentPassword')} error={s.errors.currentPassword} disabled={s.busy} />
        <PasswordField id="pw-new" label="New password" autoComplete="new-password" value={v.password} onChange={set('password')} error={s.errors.password || s.errors.newPassword} disabled={s.busy} hint="At least 8 characters with a letter and a number." />
        <PasswordField id="pw-confirm" label="Confirm new password" autoComplete="new-password" value={v.confirmPassword} onChange={set('confirmPassword')} error={s.errors.confirmPassword} disabled={s.busy} />
        <Button type="submit" disabled={s.busy}>{s.busy ? <><Spinner /> Saving…</> : 'Change password'}</Button>
      </form>
    </Card>
  );
}

function TeamSection({ canManage }) {
  const { user } = useAuth();
  const team = useApiData((signal) => listTeam({ signal }), []);
  const s = useSection();
  const [invite, setInvite] = useState({ name: '', email: '', role: 'accountant' });
  const [inviteLink, setInviteLink] = useState(null);
  const [toRemove, setToRemove] = useState(null);

  async function sendInvite(e) {
    e.preventDefault();
    const errors = {};
    if (!invite.name.trim()) errors.name = 'Name is required';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(invite.email.trim())) errors.email = 'Enter a valid email address';
    if (Object.keys(errors).length) {
      s.setErrors(errors);
      return;
    }
    const res = await s.run(() => inviteMember({ ...invite, name: invite.name.trim(), email: invite.email.trim() }));
    if (res) {
      setInviteLink(res.inviteUrl || null);
      s.setBanner({ type: 'success', message: res.emailSent ? `Invitation emailed to ${res.user.email}.` : `${res.user.email} was added, but email is not set up on the server. Send them the link below privately.` });
      setInvite({ name: '', email: '', role: 'accountant' });
      team.reload({ quiet: true });
    }
  }
  async function change(member, body, message) {
    if (await s.run(() => updateMember(member.id, body), message)) team.reload({ quiet: true });
  }
  async function remove() {
    const m = toRemove;
    setToRemove(null);
    if (await s.run(() => removeMember(m.id), `${m.email} was removed.`)) team.reload({ quiet: true });
  }

  return (
    <Card title="Team">
      <div className="space-y-4">
        {s.banner && <Alert type={s.banner.type}>{s.banner.message}</Alert>}
        {inviteLink && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <p className="font-medium">Invitation link (valid for a limited time — anyone with it can set this account’s password):</p>
            <p className="mt-1 break-all font-mono text-xs">{inviteLink}</p>
          </div>
        )}
        {team.loading && !team.data && <Loading label="Loading team…" />}
        {team.error && !team.data && <LoadError error={team.error} onRetry={team.reload} title="Could not load the team" />}
        {team.data && (
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {team.data.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-slate-900">{m.name} {m.id === user?.id && <span className="text-slate-500">(you)</span>}</p>
                  <p className="text-xs text-slate-500">{m.email} · last sign-in {formatDateTime(m.lastLoginAt)}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!m.isActive && <Badge tone="neutral">Deactivated</Badge>}
                  {canManage && m.id !== user?.id ? (
                    <>
                      <SelectField id={`role-${m.id}`} label={`Role for ${m.name}`} className="[&_label]:sr-only" value={m.role} onChange={(e) => change(m, { role: e.target.value }, `${m.email} is now ${e.target.value === 'owner' ? 'an owner' : 'an accountant'}.`)} options={[{ value: 'owner', label: 'Owner' }, { value: 'accountant', label: 'Accountant' }]} disabled={s.busy} />
                      <Button variant="ghost" size="sm" onClick={() => change(m, { isActive: !m.isActive }, `${m.email} was ${m.isActive ? 'deactivated' : 'reactivated'}.`)} disabled={s.busy}>{m.isActive ? 'Deactivate' : 'Reactivate'}</Button>
                      <Button variant="ghost" size="sm" aria-label={`Remove ${m.name}`} onClick={() => setToRemove(m)} disabled={s.busy}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
                    </>
                  ) : <Badge tone={m.role === 'owner' ? 'brand' : 'neutral'}>{m.role === 'owner' ? 'Owner' : 'Accountant'}</Badge>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {canManage && (
          <form noValidate onSubmit={sendInvite} className="grid grid-cols-1 items-end gap-3 rounded-lg bg-slate-50 p-4 sm:grid-cols-[1fr_1fr_10rem_auto]">
            <TextField id="inv-name" label="Name" value={invite.name} onChange={(e) => setInvite((x) => ({ ...x, name: e.target.value }))} error={s.errors.name} disabled={s.busy} />
            <TextField id="inv-email" label="Email" type="email" value={invite.email} onChange={(e) => setInvite((x) => ({ ...x, email: e.target.value }))} error={s.errors.email} disabled={s.busy} />
            <SelectField id="inv-role" label="Role" value={invite.role} onChange={(e) => setInvite((x) => ({ ...x, role: e.target.value }))} options={[{ value: 'accountant', label: 'Accountant' }, { value: 'owner', label: 'Owner' }]} disabled={s.busy} />
            <Button type="submit" disabled={s.busy}>{s.busy ? <Spinner /> : 'Invite'}</Button>
          </form>
        )}
        <p className="text-xs text-slate-500">Accountants can upload, review, verify and record payments. Only owners can delete invoices or payments and change settings.</p>
      </div>
      <Modal open={Boolean(toRemove)} title="Remove this team member?" onClose={() => setToRemove(null)}
        footer={<><Button variant="secondary" onClick={() => setToRemove(null)}>Cancel</Button><Button variant="danger" onClick={remove}>Remove</Button></>}>
        <p>{toRemove?.email} will lose access immediately. Their past work stays in the activity log.</p>
      </Modal>
    </Card>
  );
}
