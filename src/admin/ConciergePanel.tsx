import { useEffect, useRef, useState } from "react";
import type { AdminRequest } from "../../packages/admin/src/workflows";

type Ticket = {
  id: string;
  name: string;
  email: string;
  topic: string;
  message: string;
  status: string;
  replyStatus: string;
  adminNotes?: string;
  createdAt: string;
};
type TicketProps = {
  ticket: Ticket;
  request: AdminRequest;
  orders: (email: string) => void;
  saved: () => void;
};
function RequestCard({ ticket, request, orders, saved }: TicketProps) {
  const [status, setStatus] = useState(ticket.status);
  const [reply, setReply] = useState(ticket.replyStatus);
  const [notes, setNotes] = useState(ticket.adminNotes ?? "");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const patch = {
    ...(status !== ticket.status && { status }),
    ...(reply !== ticket.replyStatus && { replyStatus: reply }),
    ...(notes !== (ticket.adminNotes ?? "") && { adminNotes: notes }),
  };
  async function save() {
    setSaving(true);
    setMessage("");
    try {
      await request("/api/admin/concierge/" + encodeURIComponent(ticket.id), {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      setMessage("Saved.");
      saved();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Save failed. Please try again.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <article className="studio-ticket">
      <header>
        <strong>{ticket.name}</strong>
        <span>{ticket.email}</span>
        <time dateTime={ticket.createdAt}>{new Date(ticket.createdAt).toLocaleString()}</time>
      </header>
      <h3>{ticket.topic}</h3>
      <p>{ticket.message}</p>
      <div className="studio-actions">
        <a
          href={
            "mailto:" +
            encodeURIComponent(ticket.email).replace("%40", "@") +
            "?subject=" +
            encodeURIComponent("Re: " + ticket.topic)
          }
        >
          Open email draft ↗
        </a>
        <button type="button" className="admin-secondary-action" onClick={() => orders(ticket.email)}>
          Related orders
        </button>
      </div>
      <fieldset disabled={saving}>
        <label>
          Request status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="open">Open</option>
            <option value="in_progress">In progress</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
          </select>
        </label>
        <label>
          Reply status
          <select value={reply} onChange={(e) => setReply(e.target.value)}>
            <option value="not_replied">Not replied</option>
            <option value="reply_needed">Reply needed</option>
            <option value="replied">Replied</option>
          </select>
        </label>
        <label>
          Private notes
          <textarea rows={3} value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} />
        </label>
      </fieldset>
      <div className="studio-actions">
        <button disabled={saving || !Object.keys(patch).length} onClick={save}>
          Save changes
        </button>
        <small role="status">{saving ? "Saving…" : message || "Status changes do not send an email."}</small>
      </div>
    </article>
  );
}

export function ConciergePanel({
  request,
  orders,
  onSaved,
  initial,
}: {
  request: AdminRequest;
  orders: (email: string) => void;
  onSaved: () => void;
  initial: string;
}) {
  const [filter, setFilter] = useState(initial);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [total, setTotal] = useState(0);
  const [message, setMessage] = useState("");
  const latest = useRef(request);
  useEffect(() => {
    latest.current = request;
  }, [request]);
  useEffect(() => {
    const ctrl = new AbortController();
    const query = new URLSearchParams({ limit: "12", offset: String((page - 1) * 12) });
    if (filter === "waiting") query.set("unanswered", "true");
    else if (filter) query.set("status", filter);
    setMessage("Loading requests…");
    latest
      .current<Ticket[]>("/api/admin/concierge?" + query, { signal: ctrl.signal })
      .then(({ data, meta }) => {
        if (ctrl.signal.aborted) return;
        setTotal(meta?.total ?? data.length);
        setTickets(data);
        setMessage(data.length ? "" : "No requests in this view.");
        if (!data.length && page > 1) setPage(page - 1);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setMessage("Could not load requests. Try refreshing.");
      });
    return () => ctrl.abort();
  }, [filter, page, version]);
  return (
    <section className="admin-panel studio-care">
      <div className="panel-heading">
        <h2>Requests ({total})</h2>
        <label>
          View
          <select
            value={filter}
            onChange={(e) => {
              setPage(1);
              setFilter(e.target.value);
              setTickets([]);
            }}
          >
            <option value="waiting">Unanswered · oldest first</option>
            <option value="">All requests</option>
            <option value="open">Open</option>
            <option value="in_progress">In progress</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
          </select>
        </label>
        <button onClick={() => setVersion((v) => v + 1)}>Refresh</button>
      </div>
      <p role="status">{message}</p>
      {tickets.map((ticket) => (
        <RequestCard
          key={ticket.id}
          ticket={ticket}
          request={request}
          orders={orders}
          saved={() => {
            onSaved();
            setVersion((v) => v + 1);
          }}
        />
      ))}
      {total > 12 && (
        <div className="studio-actions">
          <button disabled={page === 1} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <span>Page {page}</span>
          <button disabled={page * 12 >= total} onClick={() => setPage(page + 1)}>
            Next
          </button>
        </div>
      )}
    </section>
  );
}
