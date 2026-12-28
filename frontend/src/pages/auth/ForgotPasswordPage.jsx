import { useRef, useState } from 'react';
import { Link } from 'react-router';
import AuthLayout from '../../layouts/AuthLayout';
import TextField from '../../components/ui/TextField';
import Button from '../../components/ui/Button';
import Alert from '../../components/ui/Alert';
import Spinner from '../../components/ui/Spinner';
import { forgotPassword } from '../../api/auth';
import { toApiError } from '../../api/client';
import { validateForgot } from '../../auth/validation';

/**
 * POST /api/auth/forgot-password {email}. The backend answers the same way whether or not the
 * email has an account (no account enumeration), so this page never reveals it either: the message depends only on whether
 * the server can send email.
 */
export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState(null);
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null); // null | 'sent' | 'no-email'
  const inputRef = useRef(null);

  async function onSubmit(e) {
    e.preventDefault();
    setFormError(null);
    const found = validateForgot({ email });
    setError(found.email || null);
    if (found.email) {
      inputRef.current?.focus();
      return;
    }
    setSubmitting(true);
    try {
      const res = await forgotPassword({ email: email.trim() });
      setResult(res.sent ? 'sent' : 'no-email');
    } catch (err) {
      setFormError(toApiError(err).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Reset your password"
      subtitle="Enter the email of your account. We will send you a link to choose a new password."
      footer={<>Remembered it? <Link to="/login" className="font-medium text-brand-700 hover:underline">Back to sign in</Link></>}
    >
      {result === 'no-email' ? (
        <Alert type="error">
          Email is not set up on this server, so it cannot send password reset links to anyone. Please contact the
          person who runs this app.
        </Alert>
      ) : result === 'sent' ? (
        <Alert type="success">
          If an account exists for <strong>{email.trim()}</strong>, a reset link is on its way. The link works for 1 hour.
          Check your spam folder if it does not arrive.
        </Alert>
      ) : (
        <form noValidate onSubmit={onSubmit} className="space-y-5">
          {formError && <Alert type="error">{formError}</Alert>}
          <TextField
            ref={inputRef}
            id="forgot-email"
            label="Email"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => { setEmail(e.target.value); setError(null); }}
            error={error}
            disabled={submitting}
          />
          <Button type="submit" className="w-full justify-center" disabled={submitting}>
            {submitting ? <><Spinner /> Sending…</> : 'Send reset link'}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
