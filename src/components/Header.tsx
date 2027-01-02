import { ChevronDown, Heart, Menu, Search, ShoppingBag, User, X } from "lucide-react";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { currencies, type CurrencyCode } from "../data/catalog";
import { useStore } from "../context/store-context";

import { useCatalog } from "../context/CatalogContext";
const allNavItems = [
  { label: "Shop", path: "/shop" },
  { label: "Collections", path: "/collections" },
  { label: "Gifting", path: "/shop?gifts=1" },
  { label: "Discover", path: "/lookbook" },
];

export function Header() {
  const {products,loading,error}=useCatalog();
  const preview=!products.length && !loading && !error;
  const navItems=preview ? [{label:"Previews",path:"/collections"},{label:"Lookbook",path:"/lookbook"},{label:"Client Care",path:"/client-care"}] : allNavItems;
  const [isOpen, setIsOpen] = useState(false);
  const drawerRef = useDialogFocus(isOpen, () => setIsOpen(false));
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const [isConfirmingSignOut, setIsConfirmingSignOut] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const {
    currency,
    setCurrency,
    cartCount,
    wishlist,
    customerAccount,
    openAccountPrompt,
    openCustomerProfile,
    signOutCustomer,
  } = useStore();
  const location = useLocation();

  useEffect(() => {
    if (!isAccountMenuOpen) {
      return undefined;
    }

    function closeAccountMenu(event: PointerEvent) {
      if (!accountMenuRef.current?.contains(event.target as Node)) {
        setIsAccountMenuOpen(false);
        setIsConfirmingSignOut(false);
      }
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsAccountMenuOpen(false);
        accountMenuRef.current?.querySelector("button")?.focus();
      }
    }
    document.addEventListener("keydown", closeOnEscape);
    document.addEventListener("pointerdown", closeAccountMenu);
    return () => {
      document.removeEventListener("pointerdown", closeAccountMenu);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isAccountMenuOpen]);

  function isActiveNavItem(path: string) {
    const [targetPath, targetSearch] = path.split("?");
    if (location.pathname !== targetPath) {
      return false;
    }

    const currentParams = new URLSearchParams(location.search);
    const targetParams = new URLSearchParams(targetSearch ?? "");

    if (targetParams.size > 0) {
      return Array.from(targetParams.entries()).every(
        ([key, value]) => currentParams.get(key) === value
      );
    }

    if (targetPath === "/shop") {
      return currentParams.get("gifts") !== "1";
    }

    return true;
  }

  return (
    <>
      <header className="site-header">
        <nav className="nav-shell" aria-label="Primary navigation">
          <button
            className="icon-button menu-button"
            type="button"
            aria-label="Open navigation"
            aria-expanded={isOpen}
            onClick={() => setIsOpen(true)}
          >
            <Menu size={20} />
          </button>

          <Link to="/" className="brand-mark" aria-label="SEKANAE home">
            SEKANAE
          </Link>

          <div className="desktop-nav">
            {navItems.map((item) => (
              <Link
                key={item.label}
                to={item.path}
                aria-current={isActiveNavItem(item.path) ? "page" : undefined}
                className={isActiveNavItem(item.path) ? "active" : undefined}
              >
                {item.label}
              </Link>
            ))}
          </div>

          <div className="nav-actions">
            {!preview && <Link className="icon-button search-link" to="/shop?search=1" aria-label="Search">
              <Search size={18} />
            </Link>}
            <label className="currency-picker">
              <select aria-label={`Select currency, ${currency}`} value={currency} onChange={event => setCurrency(event.target.value as CurrencyCode)}>
                {Object.entries(currencies).map(([code, meta]) => (
                  <option key={code} value={code} title={meta.label}>{code}</option>
                ))}
              </select>
              <ChevronDown size={14} aria-hidden="true" />
            </label>
            <button
              className="icon-button count-button"
              type="button"
              aria-label={`Wishlist, ${wishlist.length} ${wishlist.length === 1 ? "item" : "items"}`}
              onClick={() => {
                if (!customerAccount) {
                  openAccountPrompt("Create an account to save and view your wishlist.");
                  return;
                }

                openCustomerProfile();
              }}
            >
              <Heart size={18} />
              <span>{wishlist.length}</span>
            </button>
            <Link className="icon-button count-button" to="/cart" aria-label={`Cart, ${cartCount} ${cartCount === 1 ? "item" : "items"}`}>
              <ShoppingBag size={18} />
              <span>{cartCount}</span>
            </Link>
            <div className="account-menu-wrap" ref={accountMenuRef} onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget)) setIsAccountMenuOpen(false);
            }}>
              <button
                className={customerAccount ? "icon-button account-button is-signed-in" : "icon-button account-button"}
                type="button"
                aria-label={customerAccount ? `${customerAccount.firstName}, account menu` : "Account menu"}
                aria-expanded={isAccountMenuOpen}
                aria-controls={isAccountMenuOpen ? "account-options" : undefined}
                title={customerAccount ? `Signed in as ${customerAccount.email}` : "Account"}
                onClick={() => {
                  setIsAccountMenuOpen((open) => !open);
                  setIsConfirmingSignOut(false);
                }}
              >
                <User size={18} />
                {customerAccount && <span>{customerAccount.firstName}</span>}
              </button>
              {isAccountMenuOpen && (
                <div className="account-menu" id="account-options">
                  {customerAccount ? (
                    <>
                      <div className="account-menu-summary">
                        <strong>{customerAccount.firstName} {customerAccount.lastName}</strong>
                        <span>{customerAccount.email}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          openCustomerProfile();
                          setIsAccountMenuOpen(false);
                        }}
                      >
                        View profile
                      </button>
                      <Link to="/returns" onClick={() => setIsAccountMenuOpen(false)}>Orders &amp; returns</Link>
                      <Link to="/checkout" onClick={() => setIsAccountMenuOpen(false)}>
                        Checkout
                      </Link>
                      <button
                        type="button"
                        className={isConfirmingSignOut ? "danger-action is-confirming" : "danger-action"}
                        onClick={() => {
                          if (!isConfirmingSignOut) {
                            setIsConfirmingSignOut(true);
                            return;
                          }

                          signOutCustomer();
                          setIsAccountMenuOpen(false);
                        }}
                      >
                        {isConfirmingSignOut ? "Confirm sign out" : "Sign out"}
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="account-menu-summary">
                        <strong>SEKANAE account</strong>
                        <span>Sign in or create a profile.</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          openAccountPrompt("Sign in with an email verification code.", "sign-in");
                          setIsAccountMenuOpen(false);
                        }}
                      >
                        Sign in
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          openAccountPrompt("Create an account to save your wishlist and continue checkout.", "create");
                          setIsAccountMenuOpen(false);
                        }}
                      >
                        Create account
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </nav>
      </header>

      {isOpen && (
        <div className="mobile-menu-layer">
          <button
            className="mobile-menu-backdrop"
            aria-hidden="true"
            tabIndex={-1}
            type="button"
            aria-label="Close navigation"
            onClick={() => setIsOpen(false)}
          />
          <div ref={drawerRef} className="mobile-drawer" role="dialog" aria-modal="true" aria-label="Navigation menu">
            <div className="drawer-top">
              <span className="brand-mark">SEKANAE</span>
              <button
                className="icon-button"
                type="button"
                aria-label="Close navigation"
                onClick={() => setIsOpen(false)}
              >
                <X size={20} />
              </button>
            </div>
            <div className="drawer-links">
              {!preview && <Link to="/shop?search=1" onClick={() => setIsOpen(false)}>Search</Link>}
              {navItems.map((item) => (
                <Link key={item.label} to={item.path} onClick={() => setIsOpen(false)}>
                  {item.label}
                </Link>
              ))}
              <Link to="/about" onClick={() => setIsOpen(false)}>
                About
              </Link>
              <Link to="/bridal" onClick={() => setIsOpen(false)}>
                Bridal Atelier
              </Link>
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  if (customerAccount) {
                    openCustomerProfile();
                    return;
                  }
                  openAccountPrompt("Sign in with an email verification code.", "sign-in");
                }}
              >
                {customerAccount ? "View profile" : "Sign in"}
              </button>
              {customerAccount && <Link to="/returns" onClick={() => setIsOpen(false)}>Orders &amp; returns</Link>}
              {!customerAccount && (
                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    openAccountPrompt("Create an account to save your wishlist and continue checkout.", "create");
                  }}
                >
                  Create account
                </button>
              )}
              {customerAccount && (
                <p className="drawer-account-note">
                  Signed in as <strong>{customerAccount.email}</strong>
                </p>
              )}
            </div>
            <div className="drawer-note">
              <p>Designed for every destination.</p>
              <Link to="/client-care" onClick={() => setIsOpen(false)}>
                Client Care
              </Link>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
