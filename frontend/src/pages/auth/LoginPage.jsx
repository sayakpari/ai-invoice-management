import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import AuthLayout from '../../layouts/AuthLayout';
import TextField from '../../components/ui/TextField';
import PasswordField from '../../components/ui/PasswordField';
import Button from '../../components/ui/Button';
import Alert from '../../components/ui/Alert';
import Spinner from '../../components/ui/Spinner';
import { useAuth } from '../../auth/useAuth';
import { validateLogin } from '../../auth/validation';
import { fieldErrorsFrom } from '../../api/client';
import { DEMO_LOGIN, DEMO_NOTE } from '../../config/demo';

/**
 * POST /api/auth/login with {email, password}.
 * After success the AuthProvider becomes "authenticated" and PublicOnlyRoute redirects
 * to the page the user originally asked for (or the dashboard).
 */
export default function LoginPage() {
  const { login, notice } = useAuth();
  const location = useLocation();
  const [values, setValues] = useState({ email: '', password: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [startingDemo, setStartingDemo] = useState(false);

  // Focus the first invalid field AFTER React has re-rendered (inputs are re-enabled by then).
  const focusTarget = useRef(null);
  useEffect(() => {
    if (!focusTarget.current) return;
    document.getElementById(`login-${focusTarget.current}`)?.focus();
    focusTarget.current = null;
  });

  const update = (field) => (e) => {
    setValues((v) => ({ ...v, [field]: e.target.value }));
    if (errors[field]) setErrors((er) => ({ ...er, [field]: undefined }));
  };

  async function onSubmit(e) {
    e.preventDefault();
    setFormError(null);
    const found = validateLogin(values);
    setErrors(found);
    const first = ['email', 'password'].find((f) => found[f]);
    if (first) {
      focusTarget.current = first;
      return;
    }
    setSubmitting(true);
    try {
      await login({ email: values.email.trim(), password: values.password });
      // No navigate() here: the route guard redirects as soon as the state changes.
    } catch (apiError) {
      setErrors(fieldErrorsFrom(apiError));
      setFormError(apiError.message);
      setSubmitting(false);
      focusTarget.current = apiError.status === 401 ? 'password' : null;
    }
  }

  async function tryDemo() {
    setFormError(null);
    setErrors({});
    setSubmitting(true);
    setStartingDemo(true);
    try {
      await login(DEMO_LOGIN);
    } catch (apiError) {
      setFormError(apiError.status === 401 ? 'The demo is not available right now.' : apiError.message);
      setSubmitting(false);
      setStartingDemo(false);
    }
  }

  const redirectedFrom = location.state?.from?.pathname;

  return (
    <AuthLayout
      title="Sign in"
      subtitle="Use the email and password of your business account."
      footer={<>New here? <Link to="/register" state={location.state} className="font-medium text-brand-700 hover:underline">Create a business account</Link></>}
    >
      <form noValidate onSubmit={onSubmit} className="space-y-5">
        {formError && <Alert type="error">{formError}</Alert>}
        {!formError && notice && <Alert type={notice.type}>{notice.message}</Alert>}
        {!formError && !notice && redirectedFrom && redirectedFrom !== '/' && (
          <Alert type="info">Please sign in to continue.</Alert>
        )}
        <TextField
          id="login-email"
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          value={values.email}
          onChange={update('email')}
          error={errors.email}
          disabled={submitting}
        />
        <PasswordField
          id="login-password"
          label="Password"
          autoComplete="current-password"
          value={values.password}
          onChange={update('password')}
          error={errors.password}
          disabled={submitting}
        />
        <div className="-mt-2 flex justify-end">
          <Link to="/forgot-password" className="text-sm font-medium text-brand-700 hover:underline">Forgot password?</Link>
        </div>
        <Button type="submit" className="w-full justify-center" disabled={submitting}>
          {submitting && !startingDemo ? <><Spinner /> Signing in…</> : 'Sign in'}
        </Button>
      </form>
      {DEMO_LOGIN.password && (
        <div className="mt-6 border-t border-slate-200 pt-6">
          <Button variant="secondary" className="w-full justify-center" onClick={tryDemo} disabled={submitting} aria-describedby="demo-note">
            {startingDemo ? <><Spinner /> Opening the demo…</> : 'Try the demo'}
          </Button>
          <p id="demo-note" className="mt-2 text-center text-xs text-slate-500">{DEMO_NOTE}</p>
        </div>
      )}
    </AuthLayout>
  );
}
