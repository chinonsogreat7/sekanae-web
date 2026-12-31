import { useEffect, useState } from "react";
import { commerce } from "../api/commerce";

type Preference = { enabled: boolean };
const path = "customer/cart/reminders";

export function CartReminders() {
  const [enabled, setEnabled] = useState<boolean>();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    commerce<Preference>(path)
      .then(result => { if (active) setEnabled(result.enabled); })
      .catch(() => { if (active) setMessage("Couldn’t load your reminder preference."); });
    return () => { active = false; };
  }, [attempt]);

  async function change(next: boolean) {
    if (saving) return;
    setSaving(true);
    setEnabled(next);
    setMessage("Saving your preference…");
    try {
      const saved = await commerce<Preference>(path, { enabled: next });
      setEnabled(saved.enabled);
      setMessage(saved.enabled ? "Cart reminders are on." : "Cart reminders are off.");
    } catch {
      setEnabled(undefined);
      setMessage("We couldn’t confirm your choice. Check your preference again.");
    } finally { setSaving(false); }
  }

  return <section className="cart-reminders" aria-label="Email preferences">
    <label>
      <input type="checkbox" disabled={enabled === undefined || saving} checked={enabled === true}
        onChange={event => void change(event.target.checked)} aria-describedby="reminder-details" />
      Email me about items I leave in my cart
    </label>
    <p id="reminder-details">Up to two reminders per saved cart, including future carts. Switch off here or unsubscribe by email.</p>
    <p role="status">{message || (enabled === undefined ? "Checking your preference…" : "")}</p>
    {enabled === undefined && message &&
      <button type="button" className="text-link" onClick={() => { setMessage(""); retry(attempt + 1); }}>Check again</button>}
  </section>;
}
