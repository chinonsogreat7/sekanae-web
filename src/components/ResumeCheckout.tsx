import { useState } from "react";
import { createCheckoutSession } from "../api/orders";
import { useStore } from "../context/store-context";
import { resumableOrder } from "../utils/checkout";

export function ResumeCheckout() {
  const { cartItems, customerAccount } = useStore();
  const order = resumableOrder(cartItems);
  const [message, say] = useState(""),
    [busy, work] = useState(false);
  if (!order) return null;
  return (
    <details className="shopping-tools">
      <summary>Resume your previous payment</summary>
      <p>
        Use the original email to continue with the same delivery details and total. Stock is reserved for up
        to 35 minutes.
      </p>
      <form
        className="commerce-form"
        onSubmit={async (e) => {
          e.preventDefault();
          work(true);
          try {
            const session = await createCheckoutSession(
              order,
              String(new FormData(e.currentTarget).get("email")).trim(),
            );
            if (!session.url) throw Error();
            window.location.assign(session.url);
          } catch {
            say(
              "We couldn’t reopen payment. Check your confirmation email or contact Client Care before submitting another order.",
            );
            work(false);
          }
        }}
      >
        <label>
          Order email
          <input type="email" required name="email" defaultValue={customerAccount?.email} />
        </label>
        <button className="secondary-button" disabled={busy}>
          Resume secure payment
        </button>
        <p role="status">{message}</p>
      </form>
    </details>
  );
}
