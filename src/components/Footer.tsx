import { Camera, Mail, MapPin } from "lucide-react";
import { FormEvent, useState } from "react";
import { clientCareEmail } from "../data/client-care";
import { homeCategories } from "../utils/storefront-collections";
import {useCatalog} from "../context/CatalogContext";
import { Link,useLocation } from "react-router-dom";
import { getApiBaseUrl } from "../api/config";

const apiBaseUrl = getApiBaseUrl();

export function Footer() {
  const {products}=useCatalog();
  const {pathname}=useLocation();
  const launch=!products.length&&["/","/shop","/collections"].includes(pathname);
  const [email, setEmail] = useState("");
  const [newsletterStatus, setNewsletterStatus] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function subscribe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    setNewsletterStatus(null);

    try {
      const response = await fetch(`${apiBaseUrl}/api/newsletter/subscribe`, {
        method: "POST",
        signal: AbortSignal.timeout(12000),
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: email.trim(),
          source: "footer",
        }),
      });

      if (!response.ok) {
        throw new Error("Newsletter signup failed.");
      }

      setEmail("");
      setNewsletterStatus("You're on the list.");
    } catch {
      setNewsletterStatus("Newsletter signup is unavailable right now.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <footer className="site-footer">
      {!launch&&<section className="newsletter" aria-labelledby="newsletter-title">
        <div>
          <h2 id="newsletter-title">Sign up for SEKANAE News</h2>
          <p>
            Be the first to discover new arrivals, stories, and private client previews. Unsubscribe anytime. <Link to="/privacy">Privacy</Link>
          </p>
        </div>
        <form className="newsletter-form" onSubmit={subscribe}>
          <label htmlFor="newsletter-email" className="sr-only">
            Email address
          </label>
          <input
            id="newsletter-email"
            type="email"
            autoComplete="email"
            maxLength={254}
            disabled={isSubmitting}
            placeholder="Email address"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
          <button type="submit" disabled={isSubmitting}>{isSubmitting ? "Joining" : "Join"}</button>
          {newsletterStatus && <p className="newsletter-status" role="status">{newsletterStatus}</p>}
        </form>
      </section>}

      <div className="footer-grid">
        <div>
          <Link to="/" className="brand-mark footer-brand">
            SEKANAE
          </Link>
          <p>
            Jewellery for everyday wear and special occasions.
          </p>
        </div>
        {products.length>0?<div>
          <h3>Shop</h3>
          <Link to="/shop">All Jewellery</Link>
          {homeCategories(products).slice(0, 4).map(({ title }) => (
            <Link key={title} to={"/shop?category=" + encodeURIComponent(title)}>{title}</Link>
          ))}
          <Link to="/collections">Collections</Link>
        </div>:<div><h3>Collection</h3><Link to="/">Launch updates</Link></div>}
        <div>
          <h3>About SEKANAE</h3>
          <Link to="/bridal">Bridal Atelier</Link>
          <Link to="/about">Our Story</Link>
        </div>
        <div>
          <h3>Client Services</h3>
          <Link to="/shipping">Shipping</Link>
          <Link to="/returns">Orders &amp; returns</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/client-care">Client Care</Link>
        </div>
        <div>
          <h3>Social</h3>
          <span><Camera size={16} /> @sekanae.co</span>
          <a href={`mailto:${clientCareEmail}`}><Mail size={16} /> {clientCareEmail}</a>
          <span><MapPin size={16} /> Delivery in Malta</span>
        </div>
      </div>
    </footer>
  );
}
