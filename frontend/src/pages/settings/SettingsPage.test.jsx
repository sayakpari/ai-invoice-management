/** Settings. Shapes copy backend businessService.toProfile / teamService / authService (MOCKED backend). */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import { installFakeBackend, DEMO } from '../../test/fakeBackend';
import { renderSignedIn } from '../../test/renderApp';
import { getToken } from '../../auth/tokenStorage';
import { getBackendHealth } from '../../api/system';

vi.mock('../../api/system', () => ({ getBackendHealth: vi.fn() }));

const DEFAULT_RETURNS = [
  { code: 'GSTR-1', label: 'GSTR-1 (outward supplies)', dayOfMonth: 11, enabled: true },
  { code: 'GSTR-3B', label: 'GSTR-3B (summary return and tax payment)', dayOfMonth: 20, enabled: true },
];
const profile = (o = {}) => ({
  id: 'b1', name: 'Asha Stores', legalName: null, gstin: '27AAPFU0939F1ZV', stateCode: '27', address: null, phone: null, email: null,
  settings: { documentRetentionDays: null, reminderEmailsEnabled: false, gstFiling: { enabled: true, remindDaysBefore: 3, returns: DEFAULT_RETURNS, usingDefaults: true } },
  ...o,
});

let backend;
let current;
beforeEach(() => {
  backend = installFakeBackend();
  vi.mocked(getBackendHealth).mockResolvedValue({ status: 'ok', db: 'connected' });
  current = profile();
  backend.on('GET /business/profile', () => ({ status: 200, data: current }));
  backend.on('PUT /business/profile', ({ body }) => {
    const g = body.settings?.gstFiling;
    current = {
      ...current, ...body,
      settings: {
        ...current.settings, ...body.settings,
        gstFiling: g ? { ...current.settings.gstFiling, ...g, returns: g.returns?.length ? g.returns : DEFAULT_RETURNS, usingDefaults: !g.returns?.length } : current.settings.gstFiling,
      },
    };
    return { status: 200, data: current };
  });
  backend.on('GET /business/team', () => ({ status: 200, data: { items: [{ ...DEMO.user, lastLoginAt: '2026-12-24T04:00:00.000Z' }] } }));
});


describe('settings', () => {
  test('GST filing reminders: change a due day and the lead time, and save the whole set', async () => {
    const { user } = await renderSignedIn(backend, '/settings#gst-filing');
    const form = await screen.findByRole('group', { name: /Returns and due day/ }).then((g) => g.closest('form'));
    expect(within(form).getByText(/confirm on the GST portal/i)).toBeInTheDocument();
    expect(within(form).getByText('Default dates')).toBeInTheDocument();
    const day = within(form).getByLabelText('Due day', { selector: '#gst-r1-day' });
    await user.clear(day);
    await user.type(day, '22');
    await user.clear(within(form).getByLabelText('Remind me this many days before'));
    await user.type(within(form).getByLabelText('Remind me this many days before'), '5');
    await user.click(within(form).getByRole('button', { name: 'Save reminders' }));
    expect(await within(form).findByText('GST filing reminders saved.')).toBeInTheDocument();
    expect(backend.calls('PUT /business/profile')[0].body).toEqual({
      settings: { gstFiling: { enabled: true, remindDaysBefore: 5, returns: [DEFAULT_RETURNS[0], { ...DEFAULT_RETURNS[1], dayOfMonth: 22 }] } },
    });
    // Saved custom dates: the "reset to defaults" action appears and sends returns: [].
    await user.click(within(form).getByRole('button', { name: 'Reset to default dates' }));
    expect(await within(form).findByText('Back to the default due days.')).toBeInTheDocument();
    expect(backend.calls('PUT /business/profile')[1].body).toEqual({ settings: { gstFiling: { returns: [] } } });
  });

  test('GST filing reminders: impossible values are caught before sending', async () => {
    const { user } = await renderSignedIn(backend, '/settings');
    const form = await screen.findByRole('group', { name: /Returns and due day/ }).then((g) => g.closest('form'));
    const day = within(form).getByLabelText('Due day', { selector: '#gst-r0-day' });
    await user.clear(day);
    await user.type(day, '32');
    await user.clear(within(form).getByLabelText('Remind me this many days before'));
    await user.type(within(form).getByLabelText('Remind me this many days before'), '40');
    await user.click(within(form).getByRole('button', { name: 'Save reminders' }));
    expect(within(form).getByText('1 to 31')).toBeInTheDocument();
    expect(within(form).getByText('Between 0 and 15 days')).toBeInTheDocument();
    expect(backend.calls('PUT /business/profile')).toHaveLength(0);
  });

  test('business profile: saves only changed fields, normalising the GSTIN, and shows backend errors', async () => {
    const { user } = await renderSignedIn(backend, '/settings');
    const phone = await screen.findByLabelText('Phone');
    await user.type(phone, '022 5550 1234');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(await screen.findByText('Business profile saved.')).toBeInTheDocument();
    expect(backend.calls('PUT /business/profile')[0].body).toEqual({ phone: '022 5550 1234' });

    backend.on('PUT /business/profile', () => ({ status: 400, data: { error: { code: 'VALIDATION_ERROR', message: 'Validation failed', details: [{ path: 'gstin', message: 'Invalid GSTIN (format or checksum)' }] } } }));
    const gstin = screen.getByLabelText('GSTIN');
    await user.clear(gstin);
    await user.type(gstin, ' 27aapfu0939f1zx ');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(await screen.findByText('Invalid GSTIN (format or checksum)')).toBeInTheDocument();
    expect(backend.calls('PUT /business/profile')[1].body).toEqual({ gstin: '27AAPFU0939F1ZX' });
  });

  test('an accountant sees business settings read-only and cannot manage the team', async () => {
    backend.setUser({ role: 'accountant' });
    await renderSignedIn(backend, '/settings');
    expect(await screen.findByText(/signed in as an accountant/)).toBeInTheDocument();
    expect(await screen.findByLabelText('Business name')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save profile' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save reminders' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Invite' })).not.toBeInTheDocument();
    // Their own account is still editable.
    expect(screen.getByLabelText('Your name')).not.toBeDisabled();
  });

  test('changing the password keeps this tab signed in with the new session token', async () => {
    backend.on('POST /auth/change-password', ({ body }) => (body.currentPassword === DEMO.password
      ? { status: 200, data: { token: 'fake.jwt.new', user: DEMO.user, business: DEMO.business } }
      : { status: 400, data: { error: { code: 'BAD_REQUEST', message: 'Current password is incorrect' } } }));
    const { user } = await renderSignedIn(backend, '/settings');
    await user.type(await screen.findByLabelText('Current password'), 'wrong');
    await user.type(screen.getByLabelText('New password'), 'Newpass123');
    await user.type(screen.getByLabelText('Confirm new password'), 'Newpass123');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Current password is incorrect')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Current password'));
    await user.type(screen.getByLabelText('Current password'), DEMO.password);
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText(/Password changed/)).toBeInTheDocument();
    expect(getToken()).toBe('fake.jwt.new');
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument();
  });

  test('inviting without email set up shows the one-time link to pass on', async () => {
    backend.on('POST /business/team', ({ body }) => ({ status: 201, data: { user: { id: 'u9', name: body.name, email: body.email, role: body.role, isActive: true }, emailSent: false, inviteUrl: 'http://localhost:5173/reset-password?token=abc&email=r%40example.com&invite=1' } }));
    const { user } = await renderSignedIn(backend, '/settings');
    await user.click(await screen.findByRole('button', { name: 'Invite' }));
    expect(screen.getByText('Name is required')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Name', { selector: '#inv-name' }), 'Ravi Kumar');
    await user.type(screen.getByLabelText('Email', { selector: '#inv-email' }), 'r@example.com');
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    expect(await screen.findByText(/email is not set up on the server/)).toBeInTheDocument();
    expect(screen.getByText(/reset-password\?token=abc/)).toBeInTheDocument();
    expect(backend.calls('POST /business/team')[0].body).toEqual({ name: 'Ravi Kumar', email: 'r@example.com', role: 'accountant' });
  });

  test('a failed profile load shows an error but the account sections still work', async () => {
    backend.on('GET /business/profile', () => 'NETWORK_ERROR');
    await renderSignedIn(backend, '/settings');
    expect(await screen.findByText('Could not load settings')).toBeInTheDocument();
    expect(screen.getByLabelText('Your name')).toBeInTheDocument();
  });
});
