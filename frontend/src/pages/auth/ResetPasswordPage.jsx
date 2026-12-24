import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import AuthLayout from '../../layouts/AuthLayout';
import PasswordField from '../../components/ui/PasswordField';
import Button, { buttonClasses } from '../../components/ui/Button';
import Alert from '../../components/ui/Alert';
import Spinner from '../../components/ui/Spinner';
import { resetPassword } from '../../api/auth';
import { toApiError, fieldErrorsFrom } from '../../api/client';
import { validateReset } from '../../auth/validation';
import { useAuth } from '../../auth/useAuth';

const TOKEN_RE = /^[a-f0-9]{64}$/;

/**
 * Opened from the emailed link:  /reset-password?token=<64 hex>&email=<address>[&invite=1]
 * The same link format is used for "forgot password" and for a team invite (invite=1 → "Set your password").
 *
 * Security: the token is read once and then REMOVED from the address bar (history.replace), so it does
 * not stay in browser history or leak to other sites through the Referer header.
 * POST /api/auth/reset-password {email, token, password}. Success revokes every existing session.
 */
export default function ResetPasswordPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { status, logout } = useAuth();

  // Read the link parameters once; later renders use the remembered values.
  const [link] = useState(() => {
    const q = new URLSearchParams(location.search);
    return { token: q.get('token') || '', email: q.get('email') || '', invite: q.get('invite') === '1' };
  });
  useEffect(() => {
    if (location.search) navigate(location.pathname, { replace: true });
  }, [location.search, location.pathname, navigate]);

  const [values, setValues] = useState({ password: '', confirmPassword: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const focusTarget = useRef(null);
  useEffect(() => {
    if (!focusTarget.current) return;
    document.getElementById(`reset-${focusTarget.current}`)?.focus();
    focusTarget.current = null;
  });

  const title = link.invite ? 'Set your password' : 'Choose a new password';
  const linkValid = TOKEN_RE.test(link.token) && link.email.includes('@');

  const update = (field) => (e) => {
    setValues((v) => ({ ...v, [field]: e.target.value }));
    if (errors[field]) setErrors((er) => ({ ...er, [field]: undefined }));
  };

  async function onSubmit(e) {
    e.preventDefault();
    setFormError(null);
    const found = validateReset(values);
    setErrors(found);
    const first = ['password', 'confirmPassword'].find((f) => found[f]);
    if (first) {
      focusTarget.current = first;
      return;
    }
    setSubmitting(true);
    try {
      await resetPassword({ email: link.email, token: link.token, password: values.password });
      // The backend ended every session of this account; end this tab's session too, if any.
      if (status === 'authenticated') await logout();
      setDone(true);
    } catch (err) {
      const apiError = toApiError(err);
      setErrors(fieldErrorsFrom(apiError));
      setFormError(apiError.message);
    } finally {
      setSubmitting(false);
    }
  }

  const footer = <Link to="/login" className="font-medium text-brand-700 hover:underline">Back to sign in</Link>;

  if (!linkValid) {
    return (
      <AuthLayout title={title} footer={footer}>
        <Alert type="error">
          This link is incomplete or damaged. Open the link from the email again, or{' '}
          <Link to="/forgot-password" className="font-medium underline">request a new reset link</Link>.
        </Alert>
      </AuthLayout>
    );
  }

  if (done) {
    return (
      <AuthLayout title={title}>
        <div className="space-y-5">
          <Alert type="success">Your password has been set. For your safety you have been signed out on every device.</Alert>
          <Link to="/login" className={buttonClasses({ className: 'w-full justify-center' })}>Sign in</Link>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={title} subtitle={<>For <strong>{link.email}</strong>. Use at least 8 characters with a letter and a number.</>} footer={footer}>
      <form noValidate onSubmit={onSubmit} className="space-y-5">
        {formError && (
          <Alert type="error">
            {formError}
            {/expired|invalid/i.test(formError) && (
              <> <Link to="/forgot-password" className="font-medium underline">Request a new link</Link>.</>
            )}
          </Alert>
        )}
        <PasswordField id="reset-password" label="New password" autoComplete="new-password" value={values.password} onChange={update('password')} error={errors.password} disabled={submitting} />
        <PasswordField id="reset-confirmPassword" label="Confirm new password" autoComplete="new-password" value={values.confirmPassword} onChange={update('confirmPassword')} error={errors.confirmPassword} disabled={submitting} />
        <Button type="submit" className="w-full justify-center" disabled={submitting}>
          {submitting ? <><Spinner /> Saving…</> : 'Save password'}
        </Button>
      </form>
    </AuthLayout>
  );
}
