import type { CartItem } from "../context/store-types";
import type { CreateCheckoutOrderInput } from "../api/orders";

const storageKey = "sekanae_checkout_attempt";
type Attempt = { key: string; fingerprint: string; expires: number; orderId?: string; cart?: CartItem[] };
let fallback: Attempt | undefined;

function readAttempt(): Attempt | undefined {
  let attempt = fallback;
  try {
    attempt = JSON.parse(sessionStorage.getItem(storageKey) ?? "null") ?? fallback;
  } catch { /* Storage can be unavailable in private browsing. */ }
  if (attempt && attempt.expires > Date.now()) return attempt;
  saveAttempt(undefined);
}

function saveAttempt(attempt: Attempt | undefined) {
  fallback = attempt;
  try {
    if (attempt) sessionStorage.setItem(storageKey, JSON.stringify(attempt));
    else sessionStorage.removeItem(storageKey);
  } catch { /* In-memory retries still work. */ }
}

export async function getAttemptKey(input: Omit<CreateCheckoutOrderInput, "checkoutKey">) {
  // A changed address, cart, consent or quote is a different checkout.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(input)));
  const fingerprint = btoa(String.fromCharCode(...new Uint8Array(digest)));
  const previous = readAttempt();
  if (previous?.fingerprint === fingerprint) return previous.key;
  const key = crypto.randomUUID();
  saveAttempt({ key, fingerprint, expires: Date.now() + 24 * 60 * 60 * 1000 });
  return key;
}

export function discardAttempt() {
  saveAttempt(undefined);
}

export function rememberOrder(orderId: string, cart: CartItem[]) {
  const attempt = readAttempt();
  if (attempt) saveAttempt({ ...attempt, orderId, cart });
}

export function resumableOrder(cart: CartItem[]) {
  const attempt=readAttempt();
  return attempt?.orderId&&JSON.stringify(attempt.cart)===JSON.stringify(cart)?attempt.orderId:undefined;
}

export function finishAttempt(orderId: string, cart: CartItem[]) {
  const attempt = readAttempt();
  if (!attempt || attempt.orderId !== orderId) return false;
  saveAttempt(undefined);
  return JSON.stringify(attempt.cart) === JSON.stringify(cart);
}
