import { Mail, MessageCircle, PackageCheck, RotateCcw } from "lucide-react";
import { FormEvent, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { getApiBaseUrl } from "../api/config";
import { clientCareEmail } from "../data/client-care";
import { CustomSelect } from "../components/CustomSelect";
import { PageMeta } from "../components/PageMeta";

const apiBaseUrl = getApiBaseUrl();

export function ClientCarePage() {
  const [params] = useSearchParams();
  const defaultTopic = params.get("topic") === "order" ? "Orders and payments"
    : params.get("topic") === "bridal" ? "Bridal Atelier preview" : "Product guidance";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [topic, setTopic] = useState(defaultTopic);
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const attempt = useRef<{ body: string; id?: string } | null>(null);

  async function submitConciergeRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;
    if (name.trim().length < 2 || message.trim().length < 10) {
      setStatus("Please enter at least 2 characters for your name and 10 for your message.");
      return;
    }
    setIsSubmitting(true);
    setStatus(null);

    try {
      // Keep retries of the same message together without storing customer details on disk.
      const payload = { name: name.trim(), email: email.trim(), topic, message: message.trim() };
      const body = JSON.stringify(payload);
      if (attempt.current?.body !== body) {
        attempt.current = { body, id: crypto.randomUUID?.() };
      }
      const response = await fetch(`${apiBaseUrl}/api/concierge/request`, {
        method: "POST",
        signal: AbortSignal.timeout(20000),
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ...payload, requestId: attempt.current.id }),
      });

      if (response.status === 400) {
        setStatus("Please check your email address and the details of your request.");
        return;
      }
      if (response.status === 409) attempt.current = null;
      const data = response.ok ? (await response.json()).data : null;
      // The previous API can also return "skipped" with a persisted ticket ID during a rollout.
      const saved = data?.id && (data.status === "saved" || data.status === "skipped");
      if (!saved && data?.status !== "sent") {
        throw new Error("Concierge request failed.");
      }

      attempt.current = null;
      setName("");
      setEmail("");
      setTopic(defaultTopic);
      setMessage("");
      setStatus("Your request has been received. Client Care will reply by email.");
    } catch {
      setStatus("We couldn’t confirm receipt. Your message is still here. You can also email us directly.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="page">
      <PageMeta path="/client-care" />
      <section className="page-hero care-hero">
        <div>
          <h1>Client Care</h1>
          <p>
            Ask us about a piece, get help with an order or arrange a return.
          </p>
        </div>
      </section>
      <section className="care-layout section-pad">
        <div className="faq-grid">
          <article><PackageCheck size={22} /><h2>Shipping</h2><p>We deliver within Malta. Allow 1–2 working days to prepare your order. The delivery estimate appears at checkout.</p></article>
          <article><RotateCcw size={22} /><h2>Returns</h2><p>Eligible unused pieces may be returned within 14 days in original packaging.</p></article>
          <article><Mail size={22} /><h2>Materials</h2><p>Check the product page for materials and care advice. If you have a question, include the name of the piece below.</p></article>
          <article><MessageCircle size={22} /><h2>Concierge</h2><p>Request styling, gifting, or Bridal Atelier guidance from the SEKANAE client care team.</p></article>
        </div>
        <form className="concierge-form" onSubmit={submitConciergeRequest} onChange={() => setStatus(null)}>
          <h2>Contact Client Care</h2>
          <p>
            Use the form or email <a className="care-email" href={`mailto:${clientCareEmail}`}>{clientCareEmail}</a>.
          </p>
          <label>
            Name
            <input
              autoComplete="name"
              minLength={2}
              maxLength={140}
              disabled={isSubmitting}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
            />
          </label>
          <label>
            Email
            <input
              type="email"
              autoComplete="email"
              maxLength={254}
              disabled={isSubmitting}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <CustomSelect
            label="Topic"
            name="topic"
            disabled={isSubmitting}
            value={topic}
            onChange={setTopic}
            options={[
              "Product guidance",
              "Orders and payments",
              "Shipping and returns",
              "Gift packaging",
              "Bridal Atelier preview",
            ]}
          />
          <label>
            Message
            <textarea
              rows={5}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              minLength={10}
              maxLength={3000}
              disabled={isSubmitting}
              required
            />
          </label>
          <button className="primary-button" type="submit" disabled={isSubmitting}>
            {isSubmitting ? "Sending" : "Send request"}
          </button>
          <div role="status">{status && <p className="form-status">{status}</p>}</div>
        </form>
      </section>
    </div>
  );
}
