import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { MessageSquarePlus, SendHorizontal, Trash2, Bot } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import Button from '../../components/ui/Button';
import Alert from '../../components/ui/Alert';
import Spinner from '../../components/ui/Spinner';
import { Loading, LoadError } from '../../components/ui/LoadState';
import { sendMessage, listConversations, getConversation, deleteConversation } from '../../api/assistant';
import { toApiError } from '../../api/client';
import { useApiData } from '../../hooks/useApiData';
import { formatINR, formatDate, formatDateTime } from '../../utils/format';

const SUGGESTIONS = ['How much do I owe in total?', 'Which invoices are overdue?', 'How much GST did I pay this month?', 'Who are my top vendors this year?'];

/**
 * POST /api/ai/chat. The backend turns the question into a validated query plan, runs it on THIS
 * business's verified invoices, and words the answer (Gemini when configured, a template otherwise).
 * Numbers always come from the database, never from the language model.
 */
export default function AssistantPage() {
  const convs = useApiData((signal) => listConversations({ signal }), []);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const endRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'end' }); }, [messages, sending]);

  async function openConversation(id) {
    setActiveId(id);
    setError(null);
    if (!id) {
      setMessages([]);
      inputRef.current?.focus();
      return;
    }
    setLoadingThread(true);
    try {
      setMessages((await getConversation(id)).messages);
    } catch (err) {
      setError(toApiError(err).message);
    } finally {
      setLoadingThread(false);
    }
  }

  async function ask(question) {
    const q = question.trim();
    if (!q || sending) return;
    setError(null);
    setSending(true);
    setText('');
    const pending = { id: `pending-${Date.now()}`, role: 'user', content: q, createdAt: new Date().toISOString() };
    setMessages((m) => [...m, pending]);
    try {
      const res = await sendMessage({ message: q, conversationId: activeId || undefined });
      setMessages((m) => [...m.filter((x) => x.id !== pending.id), res.userMessage, res.assistantMessage]);
      if (!activeId) {
        setActiveId(res.conversation.id);
        convs.reload({ quiet: true });
      }
    } catch (err) {
      setMessages((m) => m.filter((x) => x.id !== pending.id));
      setText(q);
      setError(toApiError(err).message);
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }

  async function remove(id) {
    try {
      await deleteConversation(id);
      if (id === activeId) openConversation(null);
      convs.reload({ quiet: true });
    } catch (err) {
      setError(toApiError(err).message);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="AI Assistant" description="Ask about your verified invoices, payments and GST. Answers are calculated from your own records." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[16rem_1fr]">
        <nav aria-label="Conversations" className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm lg:self-start">
          <Button variant="secondary" className="w-full justify-center" onClick={() => openConversation(null)}>
            <MessageSquarePlus className="h-4 w-4" aria-hidden="true" /> New conversation
          </Button>
          {convs.loading && !convs.data && <p className="mt-3 text-sm text-slate-500" role="status">Loading…</p>}
          {convs.error && !convs.data && <p className="mt-3 text-sm text-red-700" role="alert">{convs.error.message}</p>}
          {convs.data?.length > 0 && (
            <ul className="mt-3 max-h-48 space-y-1 overflow-y-auto lg:max-h-[28rem]">
              {convs.data.map((c) => (
                <li key={c.id} className="group flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openConversation(c.id)}
                    aria-current={c.id === activeId ? 'true' : undefined}
                    className={`min-w-0 flex-1 rounded-lg px-2.5 py-2 text-left text-sm ${c.id === activeId ? 'bg-brand-50 font-medium text-brand-700' : 'text-slate-700 hover:bg-slate-100'}`}
                  >
                    <span className="block truncate">{c.title}</span>
                    <span className="block text-xs font-normal text-slate-500">{formatDateTime(c.lastMessageAt)}</span>
                  </button>
                  <button type="button" onClick={() => remove(c.id)} aria-label={`Delete conversation "${c.title}"`} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-red-600">
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </nav>

        <section aria-label="Chat" className="flex min-h-[28rem] flex-col rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-6" aria-live="polite">
            {loadingThread && <Loading label="Loading conversation…" />}
            {!loadingThread && messages.length === 0 && (
              <div className="flex flex-col items-center py-8 text-center">
                <Bot className="h-8 w-8 text-slate-400" aria-hidden="true" />
                <p className="mt-3 text-sm text-slate-600">Try one of these:</p>
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  {SUGGESTIONS.map((s) => <Button key={s} variant="secondary" size="sm" onClick={() => ask(s)} disabled={sending}>{s}</Button>)}
                </div>
              </div>
            )}
            {!loadingThread && messages.map((m) => <Message key={m.id} m={m} />)}
            {sending && <p role="status" className="flex items-center gap-2 text-sm text-slate-500"><Spinner /> Looking at your records…</p>}
            <div ref={endRef} />
          </div>
          {error && <div className="px-4 pb-2 sm:px-6"><Alert type="error">{error}</Alert></div>}
          <form onSubmit={(e) => { e.preventDefault(); ask(text); }} className="flex gap-2 border-t border-slate-200 p-3 sm:p-4">
            <label htmlFor="chat-input" className="sr-only">Your question</label>
            <input
              id="chat-input"
              ref={inputRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={1000}
              placeholder="e.g. How much do I owe Sharma Traders?"
              className="h-10 min-w-0 flex-1 rounded-lg border border-slate-300 px-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
              disabled={sending}
            />
            <Button type="submit" disabled={sending || !text.trim()} aria-label="Send">
              <SendHorizontal className="h-4 w-4" aria-hidden="true" /><span className="hidden sm:inline">Send</span>
            </Button>
          </form>
        </section>
      </div>
    </div>
  );
}

function cellValue(kind, v) {
  if (v == null || v === '') return '—';
  if (kind === 'money') return formatINR(v);
  if (kind === 'date') return formatDate(v);
  if (kind === 'text' && typeof v === 'string') return v.replace(/_/g, ' ');
  return String(v);
}

function Message({ m }) {
  if (m.role === 'user') {
    return (
      <div className="flex justify-end">
        <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-brand-600 px-4 py-2.5 text-sm text-white">{m.content}</p>
      </div>
    );
  }
  const d = m.data || {};
  const rows = (d.rows || []).slice(0, 10);
  return (
    <div className="max-w-full space-y-3 rounded-2xl rounded-bl-sm bg-slate-100 px-4 py-3 text-sm text-slate-800 sm:max-w-[90%]">
      <p className="whitespace-pre-wrap">{m.content}</p>
      {d.summary?.length > 0 && (
        <dl className="flex flex-wrap gap-2">
          {d.summary.map((s) => (
            <div key={s.label} className="rounded-lg bg-white px-3 py-1.5">
              <dt className="text-xs text-slate-500">{s.label}</dt>
              <dd className="font-semibold tabular-nums">{s.kind === 'money' ? formatINR(s.value) : s.display}</dd>
            </div>
          ))}
        </dl>
      )}
      {rows.length > 0 && d.columns?.length > 0 && (
        <div className="overflow-x-auto rounded-lg bg-white">
          <table className="min-w-full text-xs">
            <thead className="text-left text-slate-500"><tr>{d.columns.map((c) => <th key={c.key} scope="col" className="px-2.5 py-1.5 font-medium">{c.label}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {rows.map((r, i) => (
                // eslint-disable-next-line react/no-array-index-key
                <tr key={r.invoiceId || i}>
                  {d.columns.map((c) => (
                    <td key={c.key} className="whitespace-nowrap px-2.5 py-1.5">
                      {c.key === 'invoiceNumber' && r.invoiceId ? <Link to={`/invoices/${r.invoiceId}`} className="text-brand-700 hover:underline">{cellValue(c.kind, r[c.key])}</Link> : cellValue(c.kind, r[c.key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {d.rows.length > rows.length && <p className="px-2.5 py-1.5 text-xs text-slate-500">Showing 10 of {d.rows.length}.</p>}
        </div>
      )}
      {d.notes?.length > 0 && <ul className="list-disc pl-5 text-xs text-slate-600">{d.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      {m.meta?.answerMode === 'template' && <p className="text-xs text-slate-500">Worded by a template (no AI model configured). The figures are exact.</p>}
    </div>
  );
}
