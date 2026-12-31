import {Returns} from "../components/Returns";
import { maltaFreeDeliveryEUR } from "../../packages/catalog/src/destinations";
import { useEffect, useState } from "react";
import { commerce } from "../api/commerce";
import { Link } from "react-router-dom";
import { pages } from "../utils/metadata";
import { PageMeta } from "../components/PageMeta";

type LegalSection = {
  title: string;
  body: string;
};

type LegalPageProps = {
  path: string;
  updated: string;
  sections: LegalSection[];
};

function LegalPage({ path, updated, sections }: LegalPageProps) {
  const { title, description } = pages[path];
  return (
    <div className="page legal-page">
      <PageMeta path={path} />
      <section className="legal-hero">
        <div>
          <p className="microcopy">Client information</p>
          <h1>{title}</h1>
          <p>{description}</p>
          <span>Last updated {updated}</span>
        </div>
      </section>
      <section className="legal-layout section-pad">
        <aside className="legal-aside">
          <Link to="/shipping">Shipping</Link>
          <Link to="/returns">Returns</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/client-care">Client Care</Link>
        </aside>
        <div className="legal-content">
          {path==="/privacy"&&<article><h2>Shopping preferences</h2><p>Recently viewed pieces stay on this device until cleared. We use them and saved favourites to suggest pieces. You can opt in to saved cart reminders in your cart and turn them off there or by email. This choice and availability requests are separate from newsletter subscriptions. We delete pending requests after 180 days. Approved reviews display your rating and text publicly. Please omit personal details.</p></article>}
          {path==="/returns"&&<Returns/>}
          {sections.map((section) => (
            <article key={section.title}>
              <h2>{section.title}</h2>
              <p>{section.body}</p>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

export function ShippingPage() {
  type Rate = { country: string; amount: string; min: number; max: number };
  const [rate, setRate] = useState<Rate>();
  useEffect(() => {
    let current = true;
    commerce<Rate[]>("delivery").then(rows => {
      if (current) setRate(rows.find(row => row.country === "MT"));
    }).catch(() => {});
    return () => { current = false; };
  }, []);
  return (
    <LegalPage
      path="/shipping"
      updated="December 30, 2026"
      sections={[
        {
          title: "Delivery in Malta",
          body: `We currently deliver only within Malta. ${rate ? "Standard delivery costs €" + Number(rate.amount).toFixed(2) + ". " : ""}Delivery is free on orders of €${maltaFreeDeliveryEUR} or more after discounts. Review the total at checkout before paying.`,
        },
        {
          title: "Processing time",
          body: "Please allow 1–2 working days to prepare your order." + (rate ? ` Delivery takes an estimated ${rate.min}–${rate.max} working days after dispatch.` : " See checkout for your delivery estimate."),
        },
        {
          title: "Tracking",
          body: "Orders ship with tracked delivery whenever a carrier service is available. Tracking details are sent to the email used at checkout after fulfillment begins.",
        },
        {
          title: "International delivery",
          body: "International delivery and local collection are currently unavailable.",
        },
      ]}
    />
  );
}

export function ReturnsPage() {
  return (
    <LegalPage
      path="/returns"
      updated="December 31, 2026"
      sections={[
        {
          title: "Eligibility",
          body: "Eligible unused pieces may be returned within 14 days of delivery when they are unworn, undamaged, and returned with original packaging, tags, and care materials.",
        },
        {
          title: "How to start a return",
          body: "Sign in above with your order email to request a return, or contact Client Care with your order email, order number, item name, and reason for return. We will confirm eligibility and provide the next steps.",
        },
        {
          title: "Final sale items",
          body: "Personalized items, opened intimate gift sets, and select Bridal Atelier preview pieces may be final sale unless required otherwise by applicable law.",
        },
        {
          title: "Refund timing",
          body: "Approved refunds are issued to the original payment method after returned items are received and inspected. Bank or payment-provider processing times may vary.",
        },
      ]}
    />
  );
}

export function PrivacyPage() {
  return (
    <LegalPage
      path="/privacy"
      updated="December 31, 2026"
      sections={[
        {
          title: "Information we collect",
          body: "We collect information you provide when shopping, subscribing, checking out, or contacting Client Care, such as name, email, delivery details, order details, preferences, and message content.",
        },
        {
          title: "How we use information",
          body: "We use client information to operate the storefront, process orders, provide support, send requested updates, protect the service, and improve the SEKANAE experience.",
        },
        {
          title: "Cookies and saved items",
          body: "We use a session cookie to keep you signed in. Your cart, promo code and recently viewed pieces can stay on this browser after sign-out. Clear site data on shared devices to remove them. We use a temporary checkout reference to help you resume an interrupted payment.",
        },
        {
          title: "Service providers",
          body: "We may use trusted providers for hosting, payments, email, analytics, and fulfillment. These providers process information only as needed to support the services they provide to us.",
        },
        {
          title: "Your choices",
          body: "You may unsubscribe from marketing emails using the unsubscribe link or contact Client Care to request help with access, correction, or deletion of personal information where applicable.",
        },
      ]}
    />
  );
}
