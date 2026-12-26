import { CheckCircle2, Clock3 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CheckoutError, confirmCheckoutSession, type CheckoutOrder } from "../api/orders";
import { finishAttempt } from "../utils/checkout";
import { PageMeta } from "../components/PageMeta";
import { useStore } from "../context/store-context";
import { formatCurrencyAmount } from "../utils/money";

type Receipt = Pick<CheckoutOrder, "id" | "currency" | "total" | "paymentStatus">;
const messages = {
  checking: ["Checking your payment", "Please wait while we confirm your payment with Stripe."],
  missing: ["Checkout details unavailable", "We couldn’t find your payment reference. Check your email or contact Client Care before paying again."],
  failed: ["Payment incomplete", "This checkout expired or the payment failed. Your cart is still available."],
  pending: ["Payment pending", "We’re waiting for confirmation. Please check again or look for a confirmation email before making another payment."],
  error: ["We couldn’t check your payment", "Please check again or contact Client Care before making another payment."],
  paid: ["Your order is confirmed.", "Your payment is confirmed and your order is now with the SEKANAE studio."],
  refunded: ["Payment refunded", "Contact Client Care if you need help with your refund."],
};

const requests = new Map<string, Promise<Receipt>>();
function confirmOnce(id: string) {
  const active = requests.get(id);
  if (active) return active;
  const request = confirmCheckoutSession(id).finally(() => requests.delete(id));
  requests.set(id, request);
  return request;
}

export function CheckoutSuccessPage() {
  const { clearCart, cartItems, customerAccount, openAccountPrompt } = useStore();
  const currentCart = useRef({ clearCart, cartItems });
  useEffect(() => { currentCart.current = { clearCart, cartItems }; }, [cartItems, clearCart]);
  const [sessionId] = useState(() => new URLSearchParams(window.location.search).get("session_id"));
  // A history entry may display its last receipt on reload. It never authorizes an action.
  const [order, setOrder] = useState<Receipt | null>(() => sessionId ? null : window.history.state?.receipt ?? null);
  const [state, setState] = useState<keyof typeof messages>(sessionId ? "checking" : order ? "paid" : "missing");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!sessionId) return;
    const id = sessionId;
    let active = true;
    let timer: number | undefined;
    let attempts = 0;
    function waitForPayment() {
      if (attempts >= 6) setState("pending");
      else timer = window.setTimeout(refresh, 2500);
    }
    async function refresh() {
      attempts++;
      try {
        const result = await confirmOnce(id);
        if (!active) return;
        const { paymentStatus, total, currency, id: orderId } = result;
        if (paymentStatus === "failed" || paymentStatus === "refunded") {
          setState(paymentStatus);
          return;
        }
        if (paymentStatus !== "paid") return waitForPayment();

        const receipt = { id: orderId, total, currency, paymentStatus };
        setOrder(receipt);
        setState("paid");
        if (finishAttempt(orderId, currentCart.current.cartItems)) currentCart.current.clearCart();
        window.history.replaceState({ ...window.history.state, receipt }, "", window.location.pathname);
      } catch (error) {
        if (!active) return;
        if (error instanceof CheckoutError) {
          if (error.code === "CHECKOUT_SESSION_NOT_PAID") return waitForPayment();
          if (error.code === "CHECKOUT_SESSION_EXPIRED") return setState("failed");
          if (error.code === "CHECKOUT_SESSION_NOT_FOUND") return setState("missing");
        }
        setState("error");
      }
    }
    void refresh();
    return () => { active = false; window.clearTimeout(timer); };
  }, [sessionId, retry]);

  const isConfirmed = state === "paid";
  const [title, description] = messages[state];
  return (
    <div className="page section-pad">
      <PageMeta path="/checkout/success" />
      <section className="confirmation checkout-confirmation">
        {isConfirmed ? <CheckCircle2 size={42} /> : <Clock3 size={42} />}
        <p className="microcopy">Stripe checkout</p>
        <div role="status" aria-live="polite" aria-atomic="true">
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
        {order && (
          <dl className="confirmation-details">
            <div>
              <dt>Order reference</dt>
              <dd>{order.id.slice(0, 8).toUpperCase()}</dd>
            </div>
            <div>
              <dt>Total</dt>
              <dd>{formatCurrencyAmount(order.total, order.currency)}</dd>
            </div>
            <div>
              <dt>Payment</dt>
              <dd>Paid</dd>
            </div>
          </dl>
        )}
        {isConfirmed && !customerAccount && <div className="checkout-account-status"><div><strong>Keep your details for next time</strong><span>Creating an account is optional.</span></div><button type="button" onClick={() => openAccountPrompt("Create an account for your next visit.")}>Create an account</button></div>}
        <div className="confirmation-actions">
          {(state === "pending" || state === "error") && <button type="button" className="primary-button" onClick={() => { setState("checking"); setRetry((n) => n + 1); }}>Check payment status</button>}
          {state === "failed" && <Link to="/cart" className="primary-button">Return to cart</Link>}
          {(isConfirmed || state === "missing" || state === "refunded") && <Link to="/shop" className="primary-button">Continue shopping</Link>}
          <Link to="/client-care?topic=order" className="secondary-button">Contact client care</Link>
        </div>
      </section>
    </div>
  );
}
