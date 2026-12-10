import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import AuthLayout from '../../layouts/AuthLayout';
import TextField from '../../components/ui/TextField';
import PasswordField from '../../components/ui/PasswordField';
import Button from '../../components/ui/Button';
import Alert from '../../components/ui/Alert';
import Spinner from '../../components/ui/Spinner';
import { useAuth } from '../../auth/useAuth';
import { validateRegister, normalizeGstin } from '../../auth/validation';
import { fieldErrorsFrom } from '../../api/client';

/**
 * POST /api/auth/register with exactly the fields the backend accepts:
 *   name, email, password, businessName (required) and gstin (optional).
 * `confirmPassword` is checked here only and never sent. The backend makes the new user the
 * "owner" of the new business; there is deliberately no role choice.
 */
const FIELD_ORDER = ['name', 'email', 'password', 'confirmPassword', 'businessName', 'gstin'];

export default function RegisterPage() {
  const { register } = useAuth();
  const location = useLocation();
  const [values, setValues] = useState({ name: '', email: '', password: '', confirmPassword: '', businessName: '', gstin: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const update = (field) => (e) => {
    setValues((v) => ({ ...v, [field]: e.target.value }));
    if (errors[field]) setErrors((er) => ({ ...er, [field]: undefined }));
  };

  // Focus the first invalid field AFTER React has re-rendered (fields are re-enabled by then).
  const focusTarget = useRef(null);
  useEffect(() => {
    if (!focusTarget.current) return;
    document.getElementById(`register-${focusTarget.current}`)?.focus();
    focusTarget.current = null;
  });
  const focusFirst = (errs) => {
    focusTarget.current = FIELD_ORDER.find((f) => errs[f]) || null;
  };

  async function onSubmit(e) {
    e.preventDefault();
    setFormError(null);
    const found = validateRegister(values);
    setErrors(found);
    if (Object.keys(found).length) {
      focusFirst(found);
      return;
    }
    setSubmitting(true);
    try {
      await register({
        name: values.name.trim(),
        email: values.email.trim(),
        password: values.password,
        businessName: values.businessName.trim(),
        gstin: normalizeGstin(values.gstin) || undefined,
      });
    } catch (apiError) {
      const fieldErrors = fieldErrorsFrom(apiError);
      if (apiError.status === 409) fieldErrors.email = apiError.message; // email already registered
      setErrors(fieldErrors);
      setFormError(apiError.code === 'VALIDATION_ERROR' ? 'Please correct the highlighted fields.' : apiError.message);
      setSubmitting(false);
      focusFirst(fieldErrors);
    }
  }

  return (
    <AuthLayout
      title="Create your business account"
      subtitle="You will be the owner of this business and can invite your team later."
      footer={<>Already have an account? <Link to="/login" state={location.state} className="font-medium text-brand-700 hover:underline">Sign in</Link></>}
    >
      <form noValidate onSubmit={onSubmit} className="space-y-5">
        {formError && <Alert type="error">{formError}</Alert>}
        <fieldset className="space-y-5" disabled={submitting}>
          <legend className="sr-only">Your details</legend>
          <TextField id="register-name" label="Your name" autoComplete="name" value={values.name} onChange={update('name')} error={errors.name} />
          <TextField id="register-email" label="Email" type="email" autoComplete="email" inputMode="email" value={values.email} onChange={update('email')} error={errors.email} />
          <PasswordField
            id="register-password"
            label="Password"
            autoComplete="new-password"
            hint="At least 8 characters, with a letter and a number."
            value={values.password}
            onChange={update('password')}
            error={errors.password}
          />
          <PasswordField id="register-confirmPassword" label="Confirm password" autoComplete="new-password" value={values.confirmPassword} onChange={update('confirmPassword')} error={errors.confirmPassword} />
        </fieldset>
        <fieldset className="space-y-5 border-t border-slate-200 pt-5" disabled={submitting}>
          <legend className="sr-only">Your business</legend>
          <TextField id="register-businessName" label="Business name" autoComplete="organization" value={values.businessName} onChange={update('businessName')} error={errors.businessName} />
          <TextField
            id="register-gstin"
            label="GSTIN (optional)"
            autoComplete="off"
            spellCheck={false}
            className="[&_input]:uppercase"
            maxLength={20}
            hint="Your 15-character GST number. Leave empty if you don't have one yet."
            value={values.gstin}
            onChange={update('gstin')}
            error={errors.gstin}
          />
        </fieldset>
        <Button type="submit" className="w-full justify-center" disabled={submitting}>
          {submitting ? <><Spinner /> Creating account…</> : 'Create account'}
        </Button>
      </form>
    </AuthLayout>
  );
}
