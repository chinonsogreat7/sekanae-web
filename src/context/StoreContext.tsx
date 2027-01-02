import { cartLineLimit, colourStock } from "../utils/product-display";
import { colorLabel } from "../../packages/catalog/src/color-label";
import { productPath } from "../../packages/catalog/src/product-search";
import { ShareWishlist } from "../components/SharedWishlist";
import {commerce} from "../api/commerce";
import { listenForSignOut, notifySignOut } from "../api/session";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { useLocation } from "react-router-dom";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  requestCustomerCode,
  signOutCustomerSession,
  validateCustomerSession,
  verifyCustomerCode,
} from "../api/customerAuth";
import { getCustomerCart, replaceCustomerCart } from "../api/customerCart";
import { getCustomerWishlist, replaceCustomerWishlist } from "../api/customerWishlist";
import { getApiBaseUrl } from "../api/config";
import { type CurrencyCode, type Product } from "../data/catalog";
import { defaultExchangeRates, type ExchangeRates } from "../utils/money";
import { StoreContext } from "./store-context";
import type { AccountNotice, AccountPromptMode, CartItem, CustomerAccount, MarketSettingsResponse, StoreContextValue } from "./store-types";
import { useCatalog } from "./CatalogContext";
const cartStorageKey = "sekanae_cart";
const customerStorageKey = "sekanae_customer_account";
const customerTokenStorageKey = "sekanae_customer_token";
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const codePattern = /^\d{6}$/;

function sameStringList(left: string[], right: string[]) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function cartItemKey(item: CartItem) {
  return `${item.productId}::${item.color}`;
}

function sameCartItems(left: CartItem[], right: CartItem[]) {
  const leftSorted = [...left].sort((a, b) => cartItemKey(a).localeCompare(cartItemKey(b)));
  const rightSorted = [...right].sort((a, b) => cartItemKey(a).localeCompare(cartItemKey(b)));

  return leftSorted.length === rightSorted.length && leftSorted.every((item, index) => {
    const other = rightSorted[index];
    return item.productId === other.productId
      && item.color === other.color
      && item.quantity === other.quantity
      && item.giftWrap === other.giftWrap;
  });
}

function mergeCartItems(savedItems: CartItem[], localItems: CartItem[]) {
  const merged = new Map<string, CartItem>();

  for (const item of [...savedItems, ...localItems]) {
    const key = cartItemKey(item);
    const current = merged.get(key);

    merged.set(key, current
      ? {
          ...current,
          quantity: Math.min(99, Math.max(current.quantity, item.quantity)),
          giftWrap: current.giftWrap || item.giftWrap,
        }
      : item);
  }

  return [...merged.values()];
}

function readStorage<TValue>(key: string, fallback: TValue): TValue {
  if (typeof window === "undefined") {
    return fallback;
  }

  try {
    const storedValue = window.localStorage.getItem(key);
    return storedValue ? JSON.parse(storedValue) as TValue : fallback;
  } catch {
    return fallback;
  }
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const { products } = useCatalog();
  const [currency, setCurrency] = useState<CurrencyCode>("EUR");
  const [exchangeRates, setExchangeRates] = useState<ExchangeRates>(defaultExchangeRates);
  const [defaultShippingAmount, setDefaultShippingAmount] = useState(35);
  const [cartItems, setCartItems] = useState<CartItem[]>(() => readStorage<CartItem[]>(cartStorageKey, []));
  const [promoCode, setPromoCode] = useState<string>(() => {
    const saved = readStorage<unknown>("sekanae_promo_code", "");
    return typeof saved === "string" ? saved.slice(0, 40) : "";
  });
  useEffect(() => {
    try { window.localStorage.setItem("sekanae_promo_code", JSON.stringify(promoCode)); } catch { /* Keep the code in memory when storage is unavailable. */ }
  }, [promoCode]);
  const [wishlist, setWishlist] = useState<string[]>([]);
  const [customerAccount, setCustomerAccount] = useState<CustomerAccount | null>(null);
  const onPaymentReturn = useLocation().pathname.replace(/\/+$/, "") === "/checkout/success";
  const [accountPromptReason, setAccountPromptReason] = useState<string | null>(null);
  const [accountPromptMode, setAccountPromptMode] = useState<AccountPromptMode>("create");
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [pendingWishlistProductId, setPendingWishlistProductId] = useState<string | null>(null);
  const [accountDraft, setAccountDraft] = useState({
    email: "",
    firstName: "",
    lastName: "",
  });
  const [signInDraft, setSignInDraft] = useState({ email: "" });
  const [codeDraft, setCodeDraft] = useState({ code: "" });
  const [pendingAuth, setPendingAuth] = useState<{
    email: string;
    purpose: "create" | "sign-in";
    firstName?: string;
    lastName?: string;
  } | null>(null);
  const [accountFormError, setAccountFormError] = useState<string | null>(null);
  const [accountFormHelp, setAccountFormHelp] = useState<string | null>(null);
  const [isAuthSubmitting, setIsAuthSubmitting] = useState(false);
  const [accountNotice, setAccountNotice] = useState<AccountNotice | null>(null);
  const hydratedCartForEmailRef = useRef<string | null>(null);
  const customerEmail = customerAccount?.email;

  function showAccountError(message: string) {
    setAccountFormError(message);
    setAccountNotice({
      message,
      tone: "error",
    });
  }

  useEffect(() => {
    let isCurrent = true;

    fetch(`${getApiBaseUrl()}/api/market-settings`)
      .then(async (response) => {
        if (!response.ok) {
          throw new Error("Market settings unavailable.");
        }

        return response.json() as Promise<MarketSettingsResponse>;
      })
      .then((payload) => {
        if (!isCurrent) return;
        setCurrency(payload.data.defaultCurrency);
        setDefaultShippingAmount(payload.data.defaultShippingAmount);
        setExchangeRates({
          ...defaultExchangeRates,
          ...payload.data.exchangeRates,
        });
      })
      .catch(() => {
        if (!isCurrent) return;
        setExchangeRates(defaultExchangeRates);
      });

    return () => {
      isCurrent = false;
    };
  }, []);

  useEffect(() => {
    try { window.localStorage.setItem(cartStorageKey, JSON.stringify(cartItems)); } catch { /* Keep the cart in memory. */ }
  }, [cartItems]);

  useEffect(() => {
    try {
      window.localStorage.removeItem("sekanae_wishlist");
      window.localStorage.removeItem(customerStorageKey);
      window.localStorage.removeItem(customerTokenStorageKey);
      window.sessionStorage.removeItem("sekanae_pending_checkout");
    } catch { /* Session cookies work independently of Web Storage. */ }
    let active = true;
    const unsubscribe = listenForSignOut("customer", () => {
      active = false;
      clearSignedInState();
    });
    void validateCustomerSession().then(({ customer }) => {
      if (active) setCustomerAccount(current => current ?? customer);
    }).catch(() => { /* Guests can browse without a session. */ });
    return () => { active = false; unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!customerEmail) {
      hydratedCartForEmailRef.current = null;
      return undefined;
    }

    let isCurrent = true;

    getCustomerWishlist()
      .then((payload) => {
        if (!isCurrent) return;

        setWishlist((items) => {
          const mergedWishlist = [...new Set([...payload.productIds, ...items])];

          if (!sameStringList(mergedWishlist, payload.productIds)) {
            void replaceCustomerWishlist(mergedWishlist).catch(() => undefined);
          }

          return mergedWishlist;
        });
      })
      .catch(() => {
        if (!isCurrent) return;
        setAccountNotice({
          message: "Wishlist sync paused.",
          detail: "Please check your connection and refresh the page.",
          tone: "error",
        });
      });

    return () => {
      isCurrent = false;
    };
  }, [customerEmail]);

  useEffect(() => {
    if (!customerEmail) {
      hydratedCartForEmailRef.current = null;
      return undefined;
    }

    if (onPaymentReturn || hydratedCartForEmailRef.current === customerEmail) {
      return undefined;
    }

    let isCurrent = true;

    getCustomerCart()
      .then((payload) => {
        if (!isCurrent) return;

        if (payload.items.length > 0) {
          setCurrency(payload.currency);
        }

        setCartItems((items) => {
          const mergedCart = mergeCartItems(payload.items, items);
          return sameCartItems(mergedCart, items) ? items : mergedCart;
        });
        hydratedCartForEmailRef.current = customerEmail;
      })
      .catch(() => {
        if (!isCurrent) return;
        hydratedCartForEmailRef.current = customerEmail;
      });

    return () => {
      isCurrent = false;
    };
  }, [customerEmail, onPaymentReturn]);

  useEffect(() => {
    if (onPaymentReturn || !customerEmail || hydratedCartForEmailRef.current !== customerEmail) {
      return undefined;
    }

    const timeout = window.setTimeout(() => {
      void replaceCustomerCart(currency, cartItems).catch(() => undefined);
    }, 800);

    return () => window.clearTimeout(timeout);
  }, [cartItems, currency, customerEmail, onPaymentReturn]);

  useEffect(() => {
    if (!accountNotice) {
      return undefined;
    }

    if (accountNotice.tone === "error") {
      return undefined;
    }

    const timeout = window.setTimeout(() => setAccountNotice(null), 5200);
    return () => window.clearTimeout(timeout);
  }, [accountNotice]);

  const cartProducts = useMemo(
    () =>
      cartItems
        .map((item) => {
          const product = products.find((candidate) => candidate.id === item.productId);
          return product ? { ...item, product } : null;
        })
        .filter((item): item is CartItem & { product: Product } => Boolean(item)),
    [cartItems, products]
  );

  const cartCount = cartItems.reduce((total, item) => total + item.quantity, 0);
  const subtotal = cartProducts.reduce((total, item) => total + item.product.price * item.quantity, 0);
  const wishlistProducts = useMemo(
    () =>
      wishlist
        .map((productId) => products.find((product) => product.id === productId))
        .filter((product): product is Product => Boolean(product)),
    [wishlist, products],
  );

  function addToCart(productId: string, selectedColor: string) {
    const product = products.find((candidate) => candidate.id === productId);
    if (!product || colourStock(product, selectedColor) < 1) {
      setAccountNotice({ message: "Please select an available color.", tone: "error" });
      return;
    }
    const quantity = cartItems.find(item => item.productId === productId && item.color === selectedColor)?.quantity ?? 0;
    if (quantity >= cartLineLimit(product, selectedColor, cartItems)) {
      setAccountNotice({ message: "Your cart already contains the available quantity.", tone: "error" });
      return;
    }
    void commerce("activity",{event:"cart"}).catch(()=>{});
    setCartItems((items) => {
      const existing = items.find((item) => item.productId === productId && item.color === selectedColor);
      if ((existing?.quantity ?? 0) >= cartLineLimit(product, selectedColor, items)) return items;
      if (existing) {
        return items.map((item) =>
          item.productId === productId && item.color === selectedColor
            ? { ...item, quantity: Math.min(99, item.quantity + 1) }
            : item
        );
      }
      return [...items, { productId, color: selectedColor, quantity: 1, giftWrap: false }];
    });
    setAccountNotice({
      message: "Added to cart.",
      detail: [product.name, product.colors.length ? colorLabel(selectedColor) : ""].filter(Boolean).join(" · "),
    });
  }

  function removeFromCart(productId: string, color?: string) {
    const product = products.find((candidate) => candidate.id === productId);
    setCartItems((items) =>
      items.filter((item) => !(item.productId === productId && (!color || item.color === color)))
    );
    setAccountNotice({
      message: "Removed from cart.",
      detail: product ? `${product.name} was removed from your cart.` : "Your cart has been updated.",
    });
  }

  function updateQuantity(productId: string, quantity: number, color?: string) {
    if (quantity < 1) {
      removeFromCart(productId, color);
      return;
    }
    const product = products.find(candidate => candidate.id === productId);
    if (!Number.isInteger(quantity)) return;
    setCartItems(items => items.map(item => {
      if (item.productId !== productId || (color && item.color !== color)) return item;
      // Allow a shopper to reduce a stale line even if it still exceeds current stock.
      if (quantity > item.quantity && (!product || quantity > cartLineLimit(product, item.color, items))) return item;
      return { ...item, quantity };
    }));
  }

  function toggleGiftWrap(productId: string, color?: string) {
    setCartItems((items) =>
      items.map((item) =>
        item.productId === productId && (!color || item.color === color)
          ? { ...item, giftWrap: !item.giftWrap }
          : item
      )
    );
  }

  function persistCustomerWishlist(productIds: string[]) {
    if (!customerEmail) return;
    void replaceCustomerWishlist(productIds).catch(() => {
      setAccountNotice({
        message: "Wishlist sync failed.",
        detail: "Please check your connection and try again.",
        tone: "error",
      });
    });
  }

  function toggleWishlist(productId: string) {
    if (!customerAccount) {
      setPendingWishlistProductId(productId);
      openAccountPrompt("Create an account to save pieces to your wishlist.");
      return;
    }

    setWishlist((items) => {
      const isSaved = items.includes(productId);
      const nextWishlist = isSaved ? items.filter((item) => item !== productId) : [...items, productId];
      const product = products.find((candidate) => candidate.id === productId);

      persistCustomerWishlist(nextWishlist);
      setAccountNotice({
        message: isSaved ? "Removed from wishlist." : "Added to wishlist.",
        detail: product
          ? `${product.name} ${isSaved ? "was removed from" : "is now in"} your wishlist.`
          : `Your wishlist has been ${isSaved ? "updated" : "saved"}.`,
      });
      return nextWishlist;
    });
  }

  function isWishlisted(productId: string) {
    return wishlist.includes(productId);
  }

  const clearCart = useCallback(() => {
    setPromoCode("");
    setCartItems([]);
  }, []);

  function openAccountPrompt(reason = "Create an account to continue.", mode: AccountPromptMode = "create") {
    setAccountFormError(null);
    setAccountFormHelp(null);
    setAccountPromptMode(mode);
    setAccountPromptReason(reason);
    setSignInDraft({ email: customerAccount?.email ?? accountDraft.email });
    setCodeDraft({ code: "" });
  }

  function openCustomerProfile() {
    setIsProfileOpen(true);
  }

  function validateCustomerAccount(account: Omit<CustomerAccount, "createdAt">) {
    const email = account.email.trim().toLowerCase();
    const firstName = account.firstName.trim();
    const lastName = account.lastName.trim();

    if (!emailPattern.test(email)) {
      return "Enter a valid email address.";
    }

    if (firstName.length < 2) {
      return "Enter the customer's first name.";
    }

    if (lastName.length < 2) {
      return "Enter the customer's last name.";
    }

    return null;
  }

  async function createCustomerAccount(account: Omit<CustomerAccount, "createdAt">) {
    const validationError = validateCustomerAccount(account);

    if (validationError) {
      showAccountError(validationError);
      return;
    }

    const email = account.email.trim().toLowerCase();
    const firstName = account.firstName.trim();
    const lastName = account.lastName.trim();

    setIsAuthSubmitting(true);
    setAccountFormError(null);
    setAccountFormHelp(null);

    try {
      const result = await requestCustomerCode({
        email,
        firstName,
        lastName,
        purpose: "create",
      });

      setPendingAuth({ email, firstName, lastName, purpose: "create" });
      setAccountPromptMode("verify");
      setAccountPromptReason(`Enter the 6-digit code sent to ${email}.`);
      setAccountFormHelp(result.devCode ? `Development code: ${result.devCode}` : null);
    } catch (error) {
      showAccountError(error instanceof Error ? error.message : "Unable to send verification code.");
    } finally {
      setIsAuthSubmitting(false);
    }
  }

  async function signInCustomer(emailInput: string) {
    const email = emailInput.trim().toLowerCase();

    if (!emailPattern.test(email)) {
      showAccountError("Enter a valid email address.");
      return;
    }

    setIsAuthSubmitting(true);
    setAccountFormError(null);
    setAccountFormHelp(null);

    try {
      const result = await requestCustomerCode({
        email,
        purpose: "sign-in",
      });

      setPendingAuth({ email, purpose: "sign-in" });
      setAccountPromptMode("verify");
      setAccountPromptReason(`Enter the 6-digit code sent to ${email}.`);
      setAccountFormHelp(result.devCode ? `Development code: ${result.devCode}` : null);
    } catch (error) {
      showAccountError(error instanceof Error ? error.message : "Unable to send sign-in code.");
    } finally {
      setIsAuthSubmitting(false);
    }
  }

  async function verifyCustomerSignIn(codeInput: string) {
    const code = codeInput.trim();

    if (!pendingAuth) {
      showAccountError("Request a new sign-in code.");
      return;
    }

    if (!codePattern.test(code)) {
      showAccountError("Enter the 6-digit code from your email.");
      return;
    }

    setIsAuthSubmitting(true);
    setAccountFormError(null);

    try {
      const session = await verifyCustomerCode({ email: pendingAuth.email, code });
      try {
        const restored = await validateCustomerSession();
        if (restored.customer.email !== session.customer.email) throw new Error();
      } catch {
        throw new Error("Session unavailable. Allow cookies and request a new code.");
      }
      if (customerEmail && customerEmail !== session.customer.email) {
        setWishlist([]);
        setCartItems([]);
        setPromoCode("");
      }
      setCustomerAccount(session.customer);
      if (pendingWishlistProductId) {
        setWishlist((items) => {
          const nextWishlist = items.includes(pendingWishlistProductId) ? items : [...items, pendingWishlistProductId];
          return nextWishlist;
        });
        setPendingWishlistProductId(null);
      }
      setAccountPromptReason(null);
      setPendingAuth(null);
      setAccountFormHelp(null);
      setCodeDraft({ code: "" });
      setSignInDraft({ email: "" });
      setAccountDraft({ email: "", firstName: "", lastName: "" });
      setAccountNotice({
        message: pendingAuth.purpose === "create" ? `Welcome, ${session.customer.firstName}.` : `Welcome back, ${session.customer.firstName}.`,
        detail: `You are signed in as ${session.customer.email}.`,
      });
    } catch (error) {
      showAccountError(error instanceof Error ? error.message : "Unable to verify code.");
    } finally {
      setIsAuthSubmitting(false);
    }
  }

  async function signOutCustomer() {
    try {
      await signOutCustomerSession();
    } catch {
      setAccountNotice({ message: "Sign out failed.", detail: "Check your connection and try again.", tone: "error" });
      return;
    }
    notifySignOut("customer");
    clearSignedInState();
  }

  function clearSignedInState() {
    setAccountPromptReason(null);
    setPendingWishlistProductId(null);
    setAccountNotice({ message: "Signed out.", detail: "Your cart stays saved on this browser." });
    setAccountDraft({ email: "", firstName: "", lastName: "" });
    setSignInDraft({ email: "" });
    setPendingAuth(null);
    setCustomerAccount(null);
    setWishlist([]);
    setIsProfileOpen(false);
  }

  const accountRef = useDialogFocus(Boolean(accountPromptReason), () => setAccountPromptReason(null));
  const profileRef = useDialogFocus(isProfileOpen && !!customerAccount, () => setIsProfileOpen(false));
  useEffect(() => {
    if (accountPromptReason) accountRef.current?.querySelector("input")?.focus();
  }, [accountPromptMode, accountPromptReason, accountRef]);

  const value: StoreContextValue = {
    currency,
    setCurrency,
    exchangeRates,
    defaultShippingAmount,
    cartItems,
    promoCode,
    setPromoCode,
    wishlist,
    customerAccount,
    cartProducts,
    cartCount,
    subtotal,
    addToCart,
    removeFromCart,
    updateQuantity,
    toggleGiftWrap,
    toggleWishlist,
    isWishlisted,
    openAccountPrompt,
    openCustomerProfile,
    createCustomerAccount,
    signInCustomer,
    verifyCustomerSignIn,
    signOutCustomer,
    clearCart,
  };

  return (
    <StoreContext.Provider value={value}>
      {children}
      {accountPromptReason && (
        <div className="modal-backdrop account-gate-backdrop" role="dialog" aria-modal="true" ref={accountRef} aria-labelledby="account-title">
          <section className="account-gate-panel">
            <button className="icon-button modal-close" type="button" aria-label="Close account prompt" onClick={() => setAccountPromptReason(null)}>
              ×
            </button>
            <p className="microcopy">SEKANAE account</p>
            <h2 id="account-title">
              {accountPromptMode === "verify"
                ? "Enter your code"
                : accountPromptMode === "sign-in"
                  ? "Sign in"
                  : "Create your account"}
            </h2>
            <p>{accountPromptReason}</p>
            {accountPromptMode === "verify" ? (
              <form noValidate onSubmit={(event) => {
                event.preventDefault();
                void verifyCustomerSignIn(codeDraft.code);
              }}>
                {accountFormHelp && <p className="form-help">{accountFormHelp}</p>}
                <label>
                  Verification code
                  <input
                    value={codeDraft.code}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    onChange={(event) => {
                      setCodeDraft({ code: event.target.value.replace(/\D/g, "").slice(0, 6) });
                      setAccountFormError(null);
                    }}
                    autoComplete="one-time-code"
                    aria-invalid={accountFormError ? "true" : undefined}
                    required
                  />
                </label>
                <button className="primary-button" type="submit" disabled={isAuthSubmitting}>
                  {isAuthSubmitting ? "Verifying..." : "Verify and sign in"}
                </button>
                <button
                  className="text-button"
                  type="button"
                  disabled={isAuthSubmitting}
                  onClick={() => {
                    if (!pendingAuth) return;
                    if (pendingAuth.purpose === "create") {
                      void createCustomerAccount({
                        email: pendingAuth.email,
                        firstName: pendingAuth.firstName ?? "",
                        lastName: pendingAuth.lastName ?? "",
                      });
                      return;
                    }

                    void signInCustomer(pendingAuth.email);
                  }}
                >
                  Resend code
                </button>
              </form>
            ) : accountPromptMode === "sign-in" ? (
              <form noValidate onSubmit={(event) => {
                event.preventDefault();
                void signInCustomer(signInDraft.email);
              }}>
                <label>
                  Email
                  <input
                    type="email"
                    value={signInDraft.email}
                    onChange={(event) => {
                      setSignInDraft({ email: event.target.value });
                      setAccountFormError(null);
                    }}
                    autoComplete="email"
                    aria-invalid={accountFormError?.toLowerCase().includes("email") ? "true" : undefined}
                    required
                  />
                </label>
                <button className="primary-button" type="submit" disabled={isAuthSubmitting}>
                  {isAuthSubmitting ? "Sending code..." : "Send sign-in code"}
                </button>
                <button
                  className="text-button"
                  type="button"
                  disabled={isAuthSubmitting}
                  onClick={() => {
                    setAccountPromptMode("create");
                    setAccountFormError(null);
                    setAccountPromptReason("Create an account to save your wishlist and continue checkout.");
                  }}
                >
                  New here? Create account
                </button>
              </form>
            ) : (
              <form noValidate onSubmit={(event) => {
                event.preventDefault();
                void createCustomerAccount(accountDraft);
              }}>
                <label>
                  Email
                  <input
                    type="email"
                    value={accountDraft.email}
                    onChange={(event) => {
                      setAccountDraft((current) => ({ ...current, email: event.target.value }));
                      setAccountFormError(null);
                    }}
                    autoComplete="email"
                    aria-invalid={accountFormError?.toLowerCase().includes("email") ? "true" : undefined}
                    required
                  />
                </label>
                <label>
                  First name
                  <input
                    value={accountDraft.firstName}
                    onChange={(event) => {
                      setAccountDraft((current) => ({ ...current, firstName: event.target.value }));
                      setAccountFormError(null);
                    }}
                    autoComplete="given-name"
                    minLength={2}
                    aria-invalid={accountFormError?.toLowerCase().includes("first name") ? "true" : undefined}
                    required
                  />
                </label>
                <label>
                  Last name
                  <input
                    value={accountDraft.lastName}
                    onChange={(event) => {
                      setAccountDraft((current) => ({ ...current, lastName: event.target.value }));
                      setAccountFormError(null);
                    }}
                    autoComplete="family-name"
                    minLength={2}
                    aria-invalid={accountFormError?.toLowerCase().includes("last name") ? "true" : undefined}
                    required
                  />
                </label>
                <button className="primary-button" type="submit" disabled={isAuthSubmitting}>
                  {isAuthSubmitting ? "Sending code..." : "Send verification code"}
                </button>
                <button
                  className="text-button"
                  type="button"
                  disabled={isAuthSubmitting}
                  onClick={() => {
                    setAccountPromptMode("sign-in");
                    setAccountFormError(null);
                    setAccountPromptReason("Sign in with an email verification code.");
                  }}
                >
                  Already have an account? Sign in
                </button>
              </form>
            )}
          </section>
        </div>
      )}
      {isProfileOpen && customerAccount && (
        <div className="modal-backdrop account-gate-backdrop" role="dialog" aria-modal="true" ref={profileRef} aria-labelledby="profile-title">
          <section className="account-gate-panel account-profile-panel">
            <button className="icon-button modal-close" type="button" aria-label="Close profile" onClick={() => setIsProfileOpen(false)}>
              ×
            </button>
            <p className="microcopy">SEKANAE profile</p>
            <h2 id="profile-title">{customerAccount.firstName}'s account</h2>
            <dl className="profile-details">
              <div>
                <dt>Name</dt>
                <dd>{customerAccount.firstName} {customerAccount.lastName}</dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd>{customerAccount.email}</dd>
              </div>
              <div>
                <dt>Wishlist</dt>
                <dd>{wishlist.length} saved {wishlist.length === 1 ? "piece" : "pieces"}</dd>
              </div>
              <div>
                <dt>Cart</dt>
                <dd>{cartCount} {cartCount === 1 ? "item" : "items"}</dd>
              </div>
            </dl>
            {wishlistProducts.length > 0 && (
              <div className="profile-wishlist">
                <h3>Wishlist</h3>
                <ShareWishlist key={JSON.stringify(wishlist)} products={wishlistProducts}/>
                {wishlistProducts.map((product) => (
                  <div key={product.id}>
                    <a href={productPath(product.slug)} onClick={() => setIsProfileOpen(false)}>
                      <img src={product.images[0]} alt="" />
                      <span>{product.name}</span>
                    </a>
                    <button type="button" onClick={() => toggleWishlist(product.id)}>Remove</button>
                  </div>
                ))}
              </div>
            )}
            <div className="profile-actions">
              <a className="secondary-button" href="/checkout" onClick={() => setIsProfileOpen(false)}>Continue checkout</a>
              <button className="primary-button" type="button" onClick={signOutCustomer}>Sign out</button>
            </div>
          </section>
        </div>
      )}
      {accountNotice && (
        <div
          className={accountNotice.tone === "error" ? "account-toast account-toast-error" : "account-toast"}
          role={accountNotice.tone === "error" ? "alert" : "status"}
          aria-live={accountNotice.tone === "error" ? "assertive" : "polite"}
        >
          <div>
            <strong>{accountNotice.message}</strong>
            {accountNotice.detail && <span>{accountNotice.detail}</span>}
          </div>
          <button type="button" aria-label="Dismiss account message" onClick={() => setAccountNotice(null)}>
            ×
          </button>
        </div>
      )}
    </StoreContext.Provider>
  );
}
