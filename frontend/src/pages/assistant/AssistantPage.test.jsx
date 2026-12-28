/** AI Assistant. Shapes copy backend/src/services/chatService.js (MOCKED backend — no AI is called). */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import { installFakeBackend } from '../../test/fakeBackend';
import { renderSignedIn } from '../../test/renderApp';
import { getBackendHealth } from '../../api/system';

vi.mock('../../api/system', () => ({ getBackendHealth: vi.fn() }));

const answer = (q) => ({
  conversation: { id: 'c1', title: q },
  userMessage: { id: 'm1', role: 'user', content: q, createdAt: '2026-12-24T05:00:00.000Z' },
  assistantMessage: {
    id: 'm2', role: 'assistant', content: 'You owe ₹11,800.00 across 1 unpaid invoice.', createdAt: '2026-12-24T05:00:01.000Z',
    data: {
      intent: 'outstanding', title: 'Outstanding',
      summary: [{ label: 'Outstanding', value: 1180000, display: '₹11,800.00', kind: 'money' }, { label: 'Unpaid invoices', value: 1, display: '1', kind: 'count' }],
      rows: [{ invoiceId: 'inv-a', invoiceNumber: 'ST-1', vendorName: 'Sharma Traders', invoiceDate: '2026-11-01', dueDate: '2026-12-01', grandTotal: 1180000, balance: 1180000, paymentStatus: 'overdue' }],
      columns: [{ key: 'invoiceNumber', label: 'Invoice', kind: 'text' }, { key: 'dueDate', label: 'Due', kind: 'date' }, { key: 'balance', label: 'Balance', kind: 'money' }],
      notes: [],
    },
    sources: [], meta: { answerMode: 'template' },
  },
});

let backend;
let conversations;
beforeEach(() => {
  backend = installFakeBackend();
  vi.mocked(getBackendHealth).mockResolvedValue({ status: 'ok', db: 'connected' });
  conversations = [];
  backend.on('GET /ai/conversations', () => ({ status: 200, data: { items: conversations } }));
  backend.on('POST /ai/chat', ({ body }) => {
    conversations = [{ id: 'c1', title: body.message, lastMessageAt: '2026-12-24T05:00:01.000Z' }];
    return { status: 200, data: answer(body.message) };
  });
});

describe('AI assistant', () => {
  test('asking a question shows the answer, the exact figures in ₹ and a table linking to the invoice', async () => {
    const { user } = await renderSignedIn(backend, '/assistant');
    await user.type(screen.getByLabelText('Your question'), 'How much do I owe?');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('You owe ₹11,800.00 across 1 unpaid invoice.')).toBeInTheDocument();
    expect(screen.getAllByText('₹11,800.00').length).toBeGreaterThanOrEqual(2); // summary chip + table cell
    const row = within(screen.getByRole('table')).getByRole('row', { name: /ST-1/ });
    expect(row).toHaveTextContent('01/12/2026');
    expect(within(row).getByRole('link', { name: 'ST-1' })).toHaveAttribute('href', '/invoices/inv-a');
    expect(screen.getByText(/Worded by a template/)).toBeInTheDocument();
    expect(backend.calls('POST /ai/chat')[0].body).toEqual({ message: 'How much do I owe?' });
    // The new conversation appears in the list; a follow-up continues it.
    expect(await within(screen.getByRole('navigation', { name: 'Conversations' })).findByRole('button', { name: /^How much do I owe\?/ })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Your question'), 'And overdue?');
    await user.keyboard('{Enter}');
    await screen.findAllByText('You owe ₹11,800.00 across 1 unpaid invoice.');
    expect(backend.calls('POST /ai/chat')[1].body).toEqual({ message: 'And overdue?', conversationId: 'c1' });
  });

  test('waits longer than the backend can take when the AI service has to wake up', async () => {
    let timeout;
    backend.on('POST /ai/chat', ({ config, body }) => { timeout = config.timeout; return { status: 200, data: answer(body.message) }; });
    const { user } = await renderSignedIn(backend, '/assistant');
    await user.click(screen.getByRole('button', { name: 'Which invoices are overdue?' }));
    await screen.findByText('You owe ₹11,800.00 across 1 unpaid invoice.');
    expect(timeout).toBeGreaterThan(90000 + 30000 + 45000); // wake + search + wording (backend aiClient.js)
  });

  test('suggestion buttons ask straight away', async () => {
    const { user } = await renderSignedIn(backend, '/assistant');
    await user.click(screen.getByRole('button', { name: 'Which invoices are overdue?' }));
    expect(await screen.findByText('You owe ₹11,800.00 across 1 unpaid invoice.')).toBeInTheDocument();
  });

  test('a failed request shows the error and puts the question back in the box', async () => {
    backend.on('POST /ai/chat', () => ({ status: 429, data: { error: { code: 'RATE_LIMITED', message: 'Too many questions. Please wait a minute.' } } }));
    const { user } = await renderSignedIn(backend, '/assistant');
    await user.type(screen.getByLabelText('Your question'), 'Spend this month?');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Too many questions. Please wait a minute.')).toBeInTheDocument();
    expect(screen.getByLabelText('Your question')).toHaveValue('Spend this month?');
  });

  test('opens and deletes a saved conversation', async () => {
    conversations = [{ id: 'c9', title: 'GST in November', lastMessageAt: '2026-12-01T05:00:00.000Z' }];
    backend.on('GET /ai/conversations/:id', () => ({ status: 200, data: { id: 'c9', title: 'GST in November', messages: [answer('GST in November').userMessage, answer('x').assistantMessage] } }));
    backend.on('DELETE /ai/conversations/:id', () => { conversations = []; return { status: 200, data: { deleted: true } }; });
    const { user } = await renderSignedIn(backend, '/assistant');
    await user.click(await screen.findByRole('button', { name: /^GST in November/ }));
    expect(await screen.findByText('You owe ₹11,800.00 across 1 unpaid invoice.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete conversation "GST in November"' }));
    expect(await screen.findByRole('button', { name: 'Which invoices are overdue?' })).toBeInTheDocument();
    expect(backend.calls('DELETE /ai/conversations/c9')).toHaveLength(1);
  });
});
