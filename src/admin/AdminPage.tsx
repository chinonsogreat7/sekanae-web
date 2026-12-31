import "./validation-policy";
import { createProductDraft, draftToProduct, parseList, productIdFromName, productUrlError, type ProductDraft } from "./product-draft";
import { createPortal } from "react-dom";
import { isOnHold, publicationGaps, publicationHold } from "../../packages/admin/src/readiness";
import { DraftPhotos } from "./DraftPhotos";
import { ProductSearchFields } from "./ProductSearchFields";
import { productPath, searchLimits } from "../../packages/catalog/src/product-search";
import { CatalogReview } from "./CatalogReview";
import { matchesReview, reviewFilters, type ProductFilter } from "./catalog-review";
import { ProductReadiness } from "./ProductReadiness";
import { PreviewPiece } from "../components/Piece";
import { commerce } from "../api/commerce";
import type { PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { Operations } from "./Operations";
import "./studio.css";
import { AuthenticatorFields, SecurityPanel, TrustBrowserField } from "./SecurityPanel";
import { RecoveryCodesDialog } from "./RecoveryCodesDialog";
import { canView, landing, type StudioRole } from "../../packages/admin/src/permissions";
import { ConciergePanel } from "./ConciergePanel";
import { useDraftGuard } from "./useDraftGuard";
import { OrderDetail } from "./OrderDetail";
import { listenForSignOut, notifySignOut, sessionFetch } from "../api/session";
import { ArchivedCatalogPanel } from "./ArchivedCatalogPanel";
import { AdminGlobalSearch } from "./AdminGlobalSearch";
import { EmailDeliveryPanel } from "./EmailDeliveryPanel";
import { HeroEditor } from "./HeroEditor";
import { OrderFiltersPanel } from "./OrderFiltersPanel";
import { emptyOrderFilters, lowStockThreshold, productSkuSchema, type OrderFilters } from "../../packages/admin/src/workflows";
import { BulkProductImportPanel } from "./BulkProductImportPanel";
import { PromoCodesPanel } from "./PromoCodesPanel";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  BarChart3,
  Bold,
  Boxes,
  ClipboardList,
  Code2,
  Edit3,
  Eye,
  Globe2,
  Heading2,
  Italic,
  KeyRound,
  Layers3,
  Link2,
  LifeBuoy,
  List,
  ListOrdered,
  MailCheck,
  PackagePlus,
  Pilcrow,
  Send,
  Settings,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { type ChangeEvent, type ClipboardEvent, type DragEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, NavLink, useLocation, useNavigate } from "react-router-dom";
import { getApiBaseUrl } from "../api/config";
import { invalidateCatalog } from "../api/catalog-events";
import { CustomSelect } from "../components/CustomSelect";
import { categories as fallbackCategories, type Collection, type CurrencyCode, type Product } from "../data/catalog";
import { defaultExchangeRates, formatCurrencyAmount, formatMoney, type ExchangeRates } from "../utils/money";

const apiBaseUrl = getApiBaseUrl();
const adminTokenStorageKey = "sekanae_admin_token";
const adminSessionRestoreTimeoutMs = 4200;
const productsPerPage = 8;
const maxAdminImageUploadBytes = 8 * 1024 * 1024;
const contentTypes = ["journal", "newsletter", "homepage", "social", "product_story"] as const;
const contentChannels = ["website", "email", "homepage", "instagram"] as const;
const contentStatuses = ["idea", "drafting", "ready", "scheduled", "published"] as const;
const currencyOptions: CurrencyCode[] = ["USD", "GBP", "EUR", "NGN", "AED"];

type NewsletterStats = {
  subscribed: number;
  unsubscribed: number;
  campaigns: number;
};

type NewsletterCampaign = {
  id: string;
  status: string;
  recipientCount: number;
  sentCount: number;
  failedCount: number;
  failureReasons?: string[];
};

type AdminSessionResponse = {
  data: {
    authenticated: boolean;
    role: StudioRole;
    challenge?: boolean;
    setupKey?: string;
    recovering?: boolean;
    recoveryCodes?: string[];
    email: string;
    expiresAt: string;
  };
};

type Address = {
  line1: string;
  line2?: string;
  city: string;
  region?: string;
  postalCode?: string;
  country: string;
};

type Customer = {
  email: string;
  name: string;
  phone?: string;
};

type OrderStatus = Exclude<OrderFilters["status"], "">;
type PaymentStatus = Exclude<OrderFilters["paymentStatus"], "">;

type OrderItem = {
  id: string;
  productId: string;
  slug: string;
  name: string;
  color: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

export type Order = {
  id: string;
  customer: Customer;
  currency: CurrencyCode;
  subtotal: number;
  shipping: number;
  tax: number;
  total: number;
  taxRate: number;
  taxIncluded: boolean;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentProvider?: string;
  paymentReference?: string;
  shippingAddress: Address;
  billingAddress?: Address;
  notes?: string;
  items: OrderItem[];
  createdAt: string;
  updatedAt: string;
};

type CustomerProfile = {
  id: string;
  email: string;
  name?: string;
  phone?: string;
  hasAccount: boolean;
  accountCreatedAt?: string;
  accountUpdatedAt?: string;
  activeSessionCount: number;
  newsletterStatus?: "subscribed" | "unsubscribed";
  newsletterSource?: string;
  orderCount: number;
  spend: Totals;
  lastOrderAt?: string;
  firstSeenAt?: string;
  orders?: Order[];
};

type DashboardData = {
  metrics: {
    revenue: Totals;
    queues: { awaiting: number; shipping: number; unpaid: number; replies: number };
    plannedHold: boolean;
    unresolved: number;
    catalog: { published: number; draft: number; archived: number; available: number; soldOut: number };
    orders: number;
    customers: number;
    lowStock: number;
    newsletterSubscribers: number;
  };
  recentOrders: Array<{
    id: string;
    customerName: string;
    customerEmail: string;
    currency: CurrencyCode;
    total: number;
    status: string;
    paymentStatus: string;
    createdAt: string;
  }>;
  lowInventory: Array<{
    id: string;
    name: string;
    slug: string;
    category: string;
    stock: number;
  }>;
};

type CollectionDraft = Collection & {
  sortOrder: string;
};

type ProductCategoryOption = {
  id: string;
  name: string;
  image?: string;
  sortOrder: number;
};

type CategoryDraft = {
  id: string;
  name: string;
  image: string;
  sortOrder: string;
};

type ContentType = typeof contentTypes[number];
type ContentChannel = typeof contentChannels[number];
type ContentStatus = typeof contentStatuses[number];

type ContentItem = {
  id: string;
  title: string;
  contentType: ContentType;
  channel: ContentChannel;
  status: ContentStatus | "archived";
  publishAt?: string;
  owner?: string;
  brief?: string;
  ctaLabel?: string;
  ctaUrl?: string;
  createdAt: string;
  updatedAt: string;
};

type ContentDraft = {
  id: string;
  title: string;
  contentType: ContentType;
  channel: ContentChannel;
  status: ContentStatus;
  publishAt: string;
  owner: string;
  brief: string;
  ctaLabel: string;
  ctaUrl: string;
};

type StoreSettings = {
  defaultCurrency: CurrencyCode;
  defaultMarketCountry: string;
  defaultShippingAmount: number;
  vatRate: number;
  vatIncluded: boolean;
  exchangeRates: ExchangeRates;
  storeContactEmail?: string;
  apiPublicUrl: string;
  webOrigin: string;
  updatedAt?: string;
  updatedBy?: string;
};

type SettingsHealth = {
  database: boolean;
  stripe: boolean;
  email: boolean;
  media: boolean;
  adminEmail: boolean;
  apiPublicUrl: string;
  webOrigin: string;
};

type AuditLog = {
  id: string;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId?: string;
  summary: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
};

type ApiPayload<TData> = {
  data?: TData;
  meta?: {
    total?: number;
    limit?: number;
    offset?: number;
  };
  error?: {
    message?: string;
  };
};

type ApiDataPayload<TData> = ApiPayload<TData> & {
  data: TData;
};

type AdminMediaUpload = {
  url: string;
  publicId?: string;
  width?: number;
  height?: number;
  format?: string;
  bytes?: number;
};

function fileToDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();

    reader.addEventListener("load", () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
        return;
      }

      reject(new Error(`Unable to read ${file.name}.`));
    });
    reader.addEventListener("error", () => reject(new Error(`Unable to read ${file.name}.`)));
    reader.readAsDataURL(file);
  });
}

function plainTextFromHtml(value: string) {
  const documentBody = new DOMParser().parseFromString(value, "text/html").body;
  return documentBody.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function productTags(product: Product) {
  const tags = product.tags ?? [];
  return tags.length ? tags : [
    ...(product.isNew ? ["New arrival"] : []),
    ...(product.isBridalPreview ? ["Bridal preview"] : []),
  ];
}

function colorSwatchStyle(color: string) {
  return color.startsWith("#") ? { background: color } : undefined;
}

function colorSwatchClass(color: string) {
  return color.startsWith("#") ? "swatch" : `swatch swatch-${color.toLowerCase().replaceAll(" ", "-")}`;
}

function labelize(value: string) {
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function toDateTimeInputValue(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 16);
}

function createCollectionDraft(): CollectionDraft {
  return {
    id: `collection-${Date.now().toString(36)}`,
    title: "",
    description: "",
    image: "",
    cta: "",
    sortOrder: "0",
  };
}

function createCategoryDraft(): CategoryDraft {
  return {
    id: "",
    name: "",
    image: "",
    sortOrder: "0",
  };
}

function createContentDraft(): ContentDraft {
  return {
    id: "",
    title: "",
    contentType: "journal",
    channel: "website",
    status: "idea",
    publishAt: "",
    owner: "",
    brief: "",
    ctaLabel: "",
    ctaUrl: "",
  };
}

function contentToDraft(item: ContentItem): ContentDraft {
  return {
    id: item.id,
    title: item.title,
    contentType: item.contentType,
    channel: item.channel,
    status: item.status === "archived" ? "idea" : item.status,
    publishAt: toDateTimeInputValue(item.publishAt),
    owner: item.owner ?? "",
    brief: item.brief ?? "",
    ctaLabel: item.ctaLabel ?? "",
    ctaUrl: item.ctaUrl ?? "",
  };
}

function collectionToDraft(collection: Collection, sortOrder = 0): CollectionDraft {
  return {
    ...collection,
    sortOrder: String(sortOrder),
  };
}

function categoryToDraft(category: ProductCategoryOption): CategoryDraft {
  return {
    id: category.id,
    name: category.name,
    image: category.image ?? "",
    sortOrder: String(category.sortOrder),
  };
}

function productToDraft(product: Product): ProductDraft {
  return {
    id: product.id,
    sku: product.sku ?? "",
    slug: product.slug,
    name: product.name,
    category: product.category,
    collection: product.collection,
    price: String(product.price),
    colors: product.colors.join(", "),
    material: product.material,
    occasion: product.occasion.join(", "),
    images: product.images,
    imageAlt: product.imageAlt ?? {},
    seoTitle: product.seoTitle ?? "",
    metaDescription: product.metaDescription ?? "",
    description: product.description,
    detailsMaterials: product.details.materials,
    detailsDimensions: product.details.dimensions,
    detailsCare: product.details.care,
    detailsShipping: product.details.shipping,
    rating: String(product.rating),
    reviews: String(product.reviews),
    stock: String(product.stock),
    stockVersion: product.stockVersion,
    isNew: Boolean(product.isNew),
    isBridalPreview: Boolean(product.isBridalPreview),
    tags: productTags(product).join(", "),
    status: product.status ?? "draft",
  };
}

type Totals = Partial<Record<CurrencyCode, number>>;
function currencyTotals(totals: Totals) {
  const codes = currencyOptions.filter(code => totals?.[code] !== undefined);
  if (!codes.length) return "—";
  return codes.map(code => <span key={code} className="studio-amount">{code} {formatCurrencyAmount(totals[code]!, code)}</span>);
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(value));
}

function getAdminBase(pathname: string) {
  return pathname.startsWith("/admin") ? "/admin" : "/sekanae-studio";
}

function getRoutePath(pathname: string, basePath: string) {
  return pathname.slice(basePath.length).replace(/^\/+/, "") || "dashboard";
}

function getProductRoutePart(routePath: string) {
  const parts = routePath.split("/");
  return parts[0] === "products" ? parts : [];
}

function getPageTitle(routePath: string) {
  if (routePath === "dashboard") return "Dashboard";
  if (routePath === "products") return "Products";
  if (routePath === "products/new") return "New Product";
  if (routePath.startsWith("products/") && routePath.endsWith("/edit")) return "Edit Product";
  if (routePath.startsWith("products/")) return "Product Detail";
  if (routePath === "orders") return "Orders";
  if (routePath === "customers") return "Customers";
  if (routePath.startsWith("customers/")) return "Customer Detail";
  if (routePath === "collections") return "Collections";
  if (routePath === "concierge") return "Concierge";
  if (routePath === "newsletter") return "Newsletter";
  if (routePath === "content") return "Content";
  if (routePath === "markets") return "Markets";
  if (routePath === "settings") return "Settings";
  if (routePath === "audit") return "Audit Log";
  if (routePath === "security") return "Account & access";
  return "Dashboard";
}

export function AdminPage() {
  const [generation, setGeneration] = useState(0);
  return <Studio key={generation} reset={() => setGeneration(n => n+1)} />;
}

function Studio({reset}: {reset:()=>void}) {
  const location = useLocation();
  const navigate = useNavigate();
  const adminBase = getAdminBase(location.pathname);
  const routePath = getRoutePath(location.pathname, adminBase);
  const productRouteParts = getProductRoutePart(routePath);
  const routeProductId = productRouteParts[1];
  const routeCustomerId = routePath.startsWith("customers/")
    ? decodeURIComponent(routePath.replace("customers/", ""))
    : undefined;

  const [role,setRole] = useState<StudioRole>("owner");
  const [account,setAccount] = useState("");
  const [challenge, setChallenge] = useState<{ setupKey?: string; recovering?: boolean }>();
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>();
  const [usingRecovery, setUsingRecovery] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState("");
  const [trustDevice, setTrustDevice] = useState(false);
  const [securityVersion, setSecurityVersion] = useState(0);
  const loginHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (challenge || usingRecovery) loginHeading.current?.focus();
  }, [challenge, usingRecovery]);
  const [code,setCode] = useState("");
  const [newPassword,setNewPassword] = useState("");
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isRestoringAdminSession, setIsRestoringAdminSession] = useState(true);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [loginMessage, setLoginMessage] = useState<string | null>(null);
  const [newsletterStats, setNewsletterStats] = useState<NewsletterStats | null>(null);
  const [campaignResult, setCampaignResult] = useState<NewsletterCampaign | null>(null);
  const [newsletterMessage, setNewsletterMessage] = useState<string | null>(null);
  const [isSendingNewsletter, setIsSendingNewsletter] = useState(false);
  const [subject, setSubject] = useState("");
  const [previewText, setPreviewText] = useState("");
  const [html, setHtml] = useState("<p>A new SEKANAE edit is now available.</p>");
  const [text, setText] = useState("A new SEKANAE edit is now available.");
  const [isNewsletterSourceMode, setIsNewsletterSourceMode] = useState(false);
  const newsletterEditorRef = useRef<HTMLDivElement | null>(null);
  const collectionFormRef = useRef<HTMLFormElement | null>(null);
  const categoryFormRef = useRef<HTMLFormElement | null>(null);
  const contentFormRef = useRef<HTMLFormElement | null>(null);
  const productImageInputRef = useRef<HTMLInputElement | null>(null);
  const collectionImageInputRef = useRef<HTMLInputElement | null>(null);
  const categoryImageInputRef = useRef<HTMLInputElement | null>(null);
  const [adminProducts, setAdminProducts] = useState<Product[]>([]);
  const [loadedProducts, setLoadedProducts] = useState(false);
  const [showArchivedProducts, setShowArchivedProducts] = useState(false);
  const [showArchivedCollections, setShowArchivedCollections] = useState(false);
  const productsRequestId = useRef(0);
  const [productDraft, setProductDraft] = useState<ProductDraft>(() => createProductDraft());
  const preview = useRef<HTMLDialogElement>(null);
  const [savedDraft, setSavedDraft] = useState(() => JSON.stringify(createProductDraft()));
  const editing = routePath === "products/new" || routePath.endsWith("/edit");
  const dirtyProduct = editing && JSON.stringify(productDraft) !== savedDraft;
  const [dirtyHero, setDirtyHero] = useState(false);
  useDraftGuard(isAuthenticated && ((dirtyProduct && canView(role, "products")) ||
    (dirtyHero && routePath === "content" && canView(role, "content"))));
  const [productMessage, setProductMessage] = useState<string | null>(null);
  const [isSavingProduct, setIsSavingProduct] = useState(false);
  const [isUploadingImages, setIsUploadingImages] = useState(false);
  const [productImageError, setProductImageError] = useState<string | null>(null);
  const [customProductTag, setCustomProductTag] = useState("");
  const [customProductTagError, setCustomProductTagError] = useState<string | null>(null);
  const [inventoryDrafts, setInventoryDrafts] = useState<Record<string, string>>({});
  const [productPage, setProductPage] = useState(1);
  const [productSearch, setProductSearch] = useState("");
  const [productCategoryFilter, setProductCategoryFilter] = useState("");
  const [productStatusFilter, setProductStatusFilter] = useState<ProductFilter>("");
  const [productStockFilter, setProductStockFilter] = useState<"" | "low" | "out" | "available">("");
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkAction, setBulkAction] = useState<"material" | "materials" | "care" | "shipping" | "colors" | "occasion" | "dimensions" | "" | "category" | "collection" | "stock" | "new" | "bridal" | "publish" | "draft" | "archive">("");
  const [bulkActionValue, setBulkActionValue] = useState("");
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const activeOrderId = new URLSearchParams(location.search).get("order");
  const returnOrder = useRef<string | null>(null);
  const menu = useRef<HTMLDialogElement>(null);
  const openOrder = (id: string) => navigate(`${adminBase}/orders?order=${encodeURIComponent(id)}`, { state: { fromOrders: routePath === "orders" } });
  useEffect(() => {
    menu.current?.close();
    if (routePath !== "orders") return;
    if (activeOrderId) { returnOrder.current = activeOrderId; return; }
    if (returnOrder.current) {
      document.getElementById("open-" + returnOrder.current)?.focus();
      returnOrder.current = null;
    }
  }, [routePath, activeOrderId]);
  const [orderFilters, setOrderFilters] = useState<OrderFilters>(emptyOrderFilters);
  const [orderPage, setOrderPage] = useState(1);
  const ordersRequestId = useRef(0);
  const [ordersMessage, setOrdersMessage] = useState<string | null>(null);
  const [isLoadingOrders, setIsLoadingOrders] = useState(false);
  const [customers, setCustomers] = useState<CustomerProfile[]>([]);
  const [customersTotal, setCustomersTotal] = useState(0);
  const [customerPage, setCustomerPage] = useState(1);
  const [customerSearch, setCustomerSearch] = useState("");
  const [customersMessage, setCustomersMessage] = useState<string | null>(null);
  const customerSequence = useRef(0);
  const [customerLoading, setCustomerLoading] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerProfile | null>(null);
  const [dashboardData, setDashboardData] = useState<DashboardData | null>(null);
  const [savingHold, setSavingHold] = useState(false);
  const [publicCount, setPublicCount] = useState<number | null>();
  const dashboardSequence = useRef(0);
  const [dashboardMessage, setDashboardMessage] = useState<string | null>(null);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [collectionDraft, setCollectionDraft] = useState<CollectionDraft>(() => createCollectionDraft());
  const [collectionMessage, setCollectionMessage] = useState<string | null>(null);
  const [isUploadingCollectionImage, setIsUploadingCollectionImage] = useState(false);
  const [categories, setCategories] = useState<ProductCategoryOption[]>([]);
  const [categoryDraft, setCategoryDraft] = useState<CategoryDraft>(() => createCategoryDraft());
  const [categoryMessage, setCategoryMessage] = useState<string | null>(null);
  const [isUploadingCategoryImage, setIsUploadingCategoryImage] = useState(false);
  const [contentItems, setContentItems] = useState<ContentItem[]>([]);
  const [contentTotal, setContentTotal] = useState(0);
  const [contentFilter, setContentFilter] = useState<"" | ContentStatus>("");
  const [contentDraft, setContentDraft] = useState<ContentDraft>(() => createContentDraft());
  const [contentMessage, setContentMessage] = useState<string | null>(null);
  const [settingsDraft, setSettingsDraft] = useState<StoreSettings | null>(null);
  const [settingsHealth, setSettingsHealth] = useState<SettingsHealth | null>(null);
  const [settingsMessage, setSettingsMessage] = useState<string | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [auditSearch, setAuditSearch] = useState("");
  const [auditMessage, setAuditMessage] = useState<string | null>(null);
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [securityMessage, setSecurityMessage] = useState<string | null>(null);

  const selectedProduct = useMemo(() => {
    if (!routeProductId || routePath === "products/new") return undefined;
    return adminProducts.find(product => product.id === routeProductId)
      ?? adminProducts.find(product => product.slug === routeProductId);
  }, [adminProducts, routeProductId, routePath]);

  const filteredProducts = useMemo(() => {
    const search = productSearch.trim().toLowerCase();

    return adminProducts.filter((product) => {
      const matchesSearch = !search || [
        product.name,
        product.sku ?? "",
        product.slug,
        ...(product.previousSlugs ?? []),
        product.seoTitle ?? "",
        product.category,
        product.collection,
        product.material,
        product.description,
        productTags(product).join(" "),
      ].some((value) => value.toLowerCase().includes(search));
      const matchesCategory = !productCategoryFilter || product.category === productCategoryFilter;
      const matchesStatus = matchesReview(product, productStatusFilter);
      const matchesStock = productStockFilter === "available" ? product.stock > 0 : productStockFilter === "low"
        ? product.stock <= lowStockThreshold
        : productStockFilter === "out"
          ? product.stock === 0
          : true;

      return matchesSearch && matchesCategory && matchesStatus && matchesStock;
    });
  }, [adminProducts, productCategoryFilter, productSearch, productStatusFilter, productStockFilter]);
  const productPageCount = Math.max(1, Math.ceil(filteredProducts.length / productsPerPage));
  const customerPageCount = Math.max(1, Math.ceil(customersTotal / productsPerPage));
  const visibleProducts = useMemo(() => {
    const firstProduct = (productPage - 1) * productsPerPage;
    return filteredProducts.slice(firstProduct, firstProduct + productsPerPage);
  }, [filteredProducts, productPage]);
  const selectedProducts = useMemo(
    () => adminProducts.filter((product) => selectedProductIds.includes(product.id)),
    [adminProducts, selectedProductIds],
  );
  const lowStockProducts = useMemo(
    () => adminProducts.filter((product) => product.status === "published" && product.stock <= lowStockThreshold),
    [adminProducts],
  );
  const categoryOptions = useMemo(
    () => [...new Set([
      ...fallbackCategories,
      ...categories.map((category) => category.name),
      ...adminProducts.map((product) => product.category),
      productDraft.category,
    ].filter(Boolean))].sort(),
    [adminProducts, categories, productDraft.category],
  );
  const tagOptions = useMemo(
    () => [...new Set([
      "New arrival",
      "Bridal preview",
      publicationHold,
      ...adminProducts.flatMap((product) => productTags(product)),
      ...parseList(productDraft.tags),
    ].filter(Boolean))].sort(),
    [adminProducts, productDraft.tags],
  );

  useEffect(() => {
    return listenForSignOut("admin", () => window.location.reload());
  }, []);

  useEffect(() => {
    try { window.sessionStorage.removeItem(adminTokenStorageKey); } catch { /* Storage may be blocked. */ }
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), adminSessionRestoreTimeoutMs);
    let active = true;
    async function restoreSession() {
      try {
        const response = await sessionFetch(`${apiBaseUrl}/api/admin/session`, { signal: controller.signal });
        if (active && response.ok) {
          const { data } = await response.json() as AdminSessionResponse;
          if (active && data.role) { setRole(data.role); setAccount(data.email); setIsAuthenticated(true); }
        }
      } catch {
        if (active) setLoginMessage("Unable to restore your session. Please sign in again.");
      } finally {
        window.clearTimeout(timeout);
        if (active) setIsRestoringAdminSession(false);
      }
    }
    void restoreSession();
    return () => { active = false; controller.abort(); };
  }, []);

  useEffect(() => {
    if (!isAuthenticated) {
      return;
    }

    if (canView(role,"products")) { void readProducts(); void readCollections(); void readCategories(); }
    if (canView(role,"orders")) void readOrders();
    if (canView(role,"customers")) void readCustomers();
    if (role === "owner") {
      void readDashboard(); void readContent(); void readSettings(); void readAudit(); void readNewsletterStats();
    }
    // Dashboard data should hydrate only after auth changes; filters refresh through Apply.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, role]);

  useEffect(() => {
    if (productPage > productPageCount) {
      setProductPage(productPageCount);
    }
  }, [productPage, productPageCount]);

  useEffect(() => {
    setProductPage(1);
  }, [productCategoryFilter, productSearch, productStatusFilter, productStockFilter]);

  useEffect(() => {
    if (customerPage > customerPageCount) {
      setCustomerPage(customerPageCount);
    }
  }, [customerPage, customerPageCount]);

  useEffect(() => {
    if (!isNewsletterSourceMode && newsletterEditorRef.current && newsletterEditorRef.current.innerHTML !== html) {
      newsletterEditorRef.current.innerHTML = html;
    }
  }, [html, isNewsletterSourceMode]);

  useEffect(() => {
    if (routePath === "products/new") {
      setProductDraft(createProductDraft());
      setSavedDraft(JSON.stringify(createProductDraft()));
      setProductMessage(null);
      setProductImageError(null);
      setCustomProductTag("");
      setCustomProductTagError(null);
      return;
    }

    if (routePath.startsWith("products/") && routePath.endsWith("/edit") && selectedProduct) {
      setProductDraft(productToDraft(selectedProduct));
      setSavedDraft(JSON.stringify(productToDraft(selectedProduct)));
      setProductMessage(null);
      setProductImageError(null);
      setCustomProductTag("");
      setCustomProductTagError(null);
    }
  }, [routePath, selectedProduct]);

  useEffect(() => {
    if (!isAuthenticated || !canView(role,"customers") || !routeCustomerId) {
      return;
    }

    void readCustomerDetail(routeCustomerId);
    // Customer detail should refresh when the route changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, routeCustomerId, role]);

  async function readAdmin<TData>(path: string, options: RequestInit = {}): Promise<ApiDataPayload<TData>> {
    const response = await sessionFetch(`${apiBaseUrl}${path}`, {
      ...options,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...options.headers,
      },
    });
    if (response.status === 401 && path !== "/api/admin/security/password") {
      reset();
    }
    const payload = await response.json() as ApiPayload<TData>;

    if (!response.ok || payload.data === undefined) {
      throw new Error(payload.error?.message ?? `Request failed with status ${response.status}.`);
    }

    return payload as ApiDataPayload<TData>;
  }

  function selectRecovery(enabled: boolean) {
    setUsingRecovery(enabled);
    setRecoveryCode("");
    setTrustDevice(false);
    setCode("");
    setLoginMessage(null);
  }

  function clearLogin() {
    selectRecovery(false);
    setChallenge(undefined);
    setLoginPassword("");
    setNewPassword("");
  }

  async function submitAdminLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsLoggingIn(true);
    setLoginMessage(null);

    try {
      const response = await sessionFetch(`${apiBaseUrl}/api/admin/session`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: loginEmail,
          password: loginPassword,
          code: code || undefined,
          newPassword: newPassword || undefined,
          recoveryCode: usingRecovery ? recoveryCode.trim() : undefined,
          finishRecovery: challenge?.recovering || undefined,
          trustDevice: trustDevice || undefined,
        }),
      });
      const payload = await response.json() as Partial<AdminSessionResponse> & { error?: { message?: string } };

      if (response.status === 202 && payload.data?.challenge) {
        selectRecovery(false);
        setChallenge({ setupKey: payload.data.setupKey, recovering: payload.data.recovering });
        return;
      }
      if (!response.ok || !payload.data?.authenticated) {
        if (challenge?.recovering && (response.status === 401 || response.status === 400)) {
          throw new Error("Use a fresh code from your new authenticator. After ten minutes, start over with another recovery code.");
        }
        if (usingRecovery && (response.status === 401 || response.status === 400)) {
          throw new Error("Check your email, password and unused recovery code. After repeated attempts, wait ten minutes.");
        }
        throw new Error(payload.error?.message ?? "Invalid email or password.");
      }

      const check = await sessionFetch(`${apiBaseUrl}/api/admin/session`);
      if (!check.ok) throw new Error("Session unavailable. Allow cookies and try again.");
      setLoginMessage(null);
      const {data} = await check.json() as AdminSessionResponse;
      setAccount(data.email); setRole(data.role);
      clearLogin();
      setRecoveryCodes(payload.data.recoveryCodes);
      setIsAuthenticated(true);
    } catch (error) {
      setLoginMessage(error instanceof Error ? error.message : "Admin login failed.");
    } finally {
      setIsLoggingIn(false);
    }
  }

  async function signInWithPasskey() {
    if (isLoggingIn) return;
    setIsLoggingIn(true);
    try {
      const { startAuthentication } = await import("@simplewebauthn/browser");
      const { id, options } = await commerce<{ id: string; options: PublicKeyCredentialRequestOptionsJSON }>(
        "admin/passkey/options",
        { email: loginEmail, password: loginPassword },
      );
      const response = await startAuthentication({ optionsJSON: options });
      await commerce("admin/passkey/verify", { id, response });
      const data = await commerce<AdminSessionResponse["data"]>("admin/session");
      setAccount(data.email);
      setRole(data.role);
      clearLogin();
      setLoginMessage(null);
      setIsAuthenticated(true);
    } catch {
      setLoginMessage("Couldn’t verify your passkey. Try your authenticator instead.");
    } finally {
      setIsLoggingIn(false);
    }
  }

  async function signOut() {
    try {
      const response = await sessionFetch(`${apiBaseUrl}/api/admin/session`, { method: "DELETE" });
      if (!response.ok) throw new Error();
    } catch {
      setLoginMessage("Sign out failed. Check your connection and try again.");
      return;
    }
    notifySignOut("admin");
    reset();
  }

  async function readProducts() {
    if (!isAuthenticated) {
      return;
    }

    const requestId = ++productsRequestId.current;
    try {
      const payload = await readAdmin<Product[]>("/api/admin/products");
      if (requestId !== productsRequestId.current) return false;
      const productList = payload.data;
      setAdminProducts(productList);
      setInventoryDrafts(Object.fromEntries(productList.map((product) => [product.id, String(product.stock)])));
      setProductMessage(null);
      return true;
    } catch {
      if (requestId !== productsRequestId.current) return false;
      setProductMessage("Couldn’t refresh admin products. Please refresh to try again.");
      return false;
    } finally {
      if (requestId === productsRequestId.current) setLoadedProducts(true);
    }
  }

  async function readDashboard() {
    if (!isAuthenticated || role !== "owner") {
      return;
    }

    const requestId = ++dashboardSequence.current;
    setPublicCount(undefined);
    void fetch(apiBaseUrl + "/api/products?limit=1&offset=0", { cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error();
        const payload = await response.json();
        if (requestId === dashboardSequence.current) setPublicCount(Number.isInteger(payload.meta?.total) ? payload.meta.total : null);
      }).catch(() => { if (requestId === dashboardSequence.current) setPublicCount(null); });
    try {
      const payload = await readAdmin<DashboardData>("/api/admin/dashboard");
      if (requestId !== dashboardSequence.current) return;
      setDashboardData(payload.data);
      setDashboardMessage(null);
    } catch (error) {
      if (requestId !== dashboardSequence.current) return;
      setDashboardData(null);
      setDashboardMessage(error instanceof Error ? error.message : "Dashboard metrics are unavailable.");
    }
  }

  async function readCollections() {
    try {
      const response = await fetch(`${apiBaseUrl}/api/collections`);
      const payload = await response.json() as ApiPayload<Collection[]>;

      if (!response.ok || !payload.data) {
        throw new Error(payload.error?.message ?? "Collections are unavailable.");
      }

      setCollections(payload.data);
      setCollectionMessage(null);
    } catch (error) {
      setCollections([]);
      setCollectionMessage(error instanceof Error ? error.message : "Collections are unavailable.");
    }
  }

  async function readCategories() {
    if (!isAuthenticated) {
      return;
    }

    try {
      const payload = await readAdmin<ProductCategoryOption[]>("/api/admin/categories");
      setCategories(payload.data);
      setCategoryMessage(null);
    } catch (error) {
      setCategories([]);
      setCategoryMessage(error instanceof Error ? error.message : "Categories are unavailable.");
    }
  }

  async function saveCollection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCollectionMessage(null);

    if (!collectionDraft.image.trim()) {
      setCollectionMessage("Upload a collection image before saving.");
      return;
    }

    try {
      const payload = await readAdmin<Collection>("/api/admin/collections", {
        method: "POST",
        body: JSON.stringify({
          id: collectionDraft.id.trim(),
          title: collectionDraft.title.trim(),
          description: collectionDraft.description.trim(),
          image: collectionDraft.image.trim(),
          cta: collectionDraft.cta.trim(),
          sortOrder: Number(collectionDraft.sortOrder),
        }),
      });

      setCollectionMessage(`${payload.data.title} has been saved.`);
      setCollectionDraft(collectionToDraft(payload.data));
      await readCollections();
      await readAudit();
    } catch (error) {
      setCollectionMessage(error instanceof Error ? error.message : "Collection save failed.");
    }
  }

  async function archiveCollection(collectionId: string) {
    if (!window.confirm("Archive this collection?")) {
      return;
    }

    try {
      await readAdmin<{ archived: boolean }>(`/api/admin/collections/${encodeURIComponent(collectionId)}`, {
        method: "DELETE",
      });
      setCollections(current => current.filter(item => item.id !== collectionId));
      invalidateCatalog("");
      setCollectionDraft(createCollectionDraft());
      await readCollections();
      setCollectionMessage("Collection archived. Find it under Archived collections to unarchive it.");
      await readAudit();
    } catch (error) {
      setCollectionMessage(error instanceof Error ? error.message : "Collection archive failed.");
    }
  }

  function editCollection(collection: Collection, index: number) {
    setCollectionDraft(collectionToDraft(collection, index));
    setCollectionMessage(`Editing ${collection.title}. Update the form and save when ready.`);
    collectionFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function saveCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCategoryMessage(null);

    try {
      const payload = await readAdmin<ProductCategoryOption>("/api/admin/categories", {
        method: "POST",
        body: JSON.stringify({
          id: categoryDraft.id.trim() || undefined,
          name: categoryDraft.name.trim(),
          image: categoryDraft.image.trim() || undefined,
          sortOrder: Number(categoryDraft.sortOrder),
        }),
      });

      setCategoryMessage(`${payload.data.name} has been saved.`);
      setCategoryDraft(categoryToDraft(payload.data));
      await readCategories();
      await readProducts();
      await readAudit();
    } catch (error) {
      setCategoryMessage(error instanceof Error ? error.message : "Category save failed.");
    }
  }

  async function archiveCategory(categoryId: string) {
    if (!window.confirm("Archive this category? Existing products will keep their category text, but the category will be removed from admin category options.")) {
      return;
    }

    try {
      await readAdmin<{ archived: boolean }>(`/api/admin/categories/${encodeURIComponent(categoryId)}`, {
        method: "DELETE",
      });
      setCategoryMessage("Category archived.");
      setCategoryDraft(createCategoryDraft());
      await readCategories();
      await readProducts();
      await readAudit();
    } catch (error) {
      setCategoryMessage(error instanceof Error ? error.message : "Category archive failed.");
    }
  }

  function editCategory(category: ProductCategoryOption) {
    setCategoryDraft(categoryToDraft(category));
    setCategoryMessage(`Editing ${category.name}. Update the form and save when ready.`);
    categoryFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function saveProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!isAuthenticated) {
      setProductMessage("Sign in again to continue.");
      return;
    }

    const sku = productSkuSchema.safeParse(productDraft.sku);
    if (!sku.success) {
      setProductMessage(sku.error.issues[0].message);
      return;
    }
    if (sku.data && adminProducts.some((product) => product.sku === sku.data && product.id !== productDraft.id)) {
      setProductMessage("Another product already uses this SKU.");
      return;
    }
    const urlError = productUrlError(productDraft, adminProducts, routePath === "products/new");
    if (urlError) {
      setProductMessage(urlError);
      document.getElementById("product-url")?.focus();
      return;
    }
    const product = { ...draftToProduct(productDraft), sku: sku.data };
    if (routePath === "products/new" && adminProducts.some(item => item.id === product.id)) {
      setProductMessage("This name generates an existing product ID. Change the name or edit the existing product.");
      return;
    }
    const gaps = publicationGaps(product);
    if (productDraft.status === "published" && gaps.length) {
      setProductMessage("Required to publish — " + gaps.join(", "));
      return;
    }

    setIsSavingProduct(true);
    setProductMessage(null);

    try {
      const payload = await readAdmin<Product>("/api/admin/products", {
        method: "POST",
        body: JSON.stringify(product),
      });

      setProductMessage(`${payload.data.name} has been saved as ${labelize(payload.data.status ?? "published")}.`);
      setProductDraft(productToDraft(payload.data));
      setSavedDraft(JSON.stringify(productToDraft(payload.data)));
      invalidateCatalog(payload.data.id);
      await readProducts();
      await readDashboard();
      await readAudit();
      navigate(`${adminBase}/products/${encodeURIComponent(payload.data.id)}`);
    } catch (error) {
      setProductMessage(error instanceof Error ? error.message : "Product save failed.");
    } finally {
      setIsSavingProduct(false);
    }
  }

  function removeArchivedProduct(productId: string) {
    productsRequestId.current += 1;
    setAdminProducts((current) => current.filter((product) => product.id !== productId));
    setSelectedProductIds((current) => current.filter((id) => id !== productId));
    invalidateCatalog(productId);
  }

  async function archiveProduct(productId: string) {
    if (!window.confirm("Archive this product? It will be hidden from the live catalog.")) {
      return;
    }

    try {
      await readAdmin<{ archived: boolean }>(`/api/admin/products/${encodeURIComponent(productId)}`, {
        method: "DELETE",
      });
      removeArchivedProduct(productId);
      const refreshed = await readProducts();
      setProductMessage(refreshed ? "Product archived. Find it under Archived products to unarchive it." : "Product archived, but the list couldn’t refresh. Please refresh to try again.");
      await readDashboard();
      await readAudit();
      if (routePath.startsWith("products/") && routePath !== "products") {
        navigate(`${adminBase}/products`);
      }
    } catch (error) {
      setProductMessage(error instanceof Error ? error.message : "Product archive failed.");
    }
  }

  function toggleProductSelection(productId: string) {
    setSelectedProductIds((current) => (
      current.includes(productId)
        ? current.filter((selectedId) => selectedId !== productId)
        : [...current, productId]
    ));
  }

  function toggleVisibleProductSelection() {
    const visibleIds = visibleProducts.map((product) => product.id);
    const allVisibleSelected = visibleIds.every((productId) => selectedProductIds.includes(productId));

    setSelectedProductIds((current) => {
      if (allVisibleSelected) {
        return current.filter((productId) => !visibleIds.includes(productId));
      }

      return [...new Set([...current, ...visibleIds])];
    });
  }

  const needsBulkValue = ["category","collection","material","materials","care","shipping","dimensions","colors","occasion","stock"].includes(bulkAction);
  async function runBulkProductAction() {
    if (bulkBusy) return;
    if (!selectedProducts.length) {
      setProductMessage("Select products before running a bulk action.");
      return;
    }

    if (!bulkAction) {
      setProductMessage("Choose a bulk action first.");
      return;
    }

    if (bulkAction === "archive" && !window.confirm(`Archive ${selectedProducts.length} selected product${selectedProducts.length === 1 ? "" : "s"}?`)) {
      return;
    }

    if (needsBulkValue && !bulkActionValue.trim()) {
      setProductMessage("Enter the value to apply.");
      return;
    }
    if (bulkAction === "publish") {
      const issues = selectedProducts.flatMap(product => {
        const gaps = publicationGaps(product);
        return gaps.length ? [product.name + " — " + gaps.join(", ")] : [];
      });
      if (issues.length) {
        setProductMessage("Nothing published. Complete these fields first. " + issues.join(". "));
        return;
      }
    }
    if (bulkAction !== "archive" && !window.confirm(
      "Apply " + bulkAction + (needsBulkValue ? " = " + bulkActionValue.trim() : "") +
      " to " + selectedProducts.length + " products across all pages? " +
      selectedProducts.map(p => p.sku ?? p.name).join(", ")
    )) return;
    setBulkBusy(true);
    setProductMessage(`Running bulk action for ${selectedProducts.length} product${selectedProducts.length === 1 ? "" : "s"}...`);

    const failures: string[] = [];
    const failedIds: string[] = [];

    for (const product of selectedProducts) {
      try {
        if (bulkAction === "archive") {
          await readAdmin<{ archived: boolean }>(`/api/admin/products/${encodeURIComponent(product.id)}`, {
            method: "DELETE",
          });
          removeArchivedProduct(product.id);
          continue;
        }

        if (bulkAction === "stock") {
          const quantity = Number(bulkActionValue);

          if (!Number.isInteger(quantity) || quantity < 0) {
            throw new Error("Stock must be a non-negative whole number.");
          }

          await readAdmin<Product>(`/api/admin/products/${encodeURIComponent(product.id)}/inventory`, {
            method: "PATCH",
            body: JSON.stringify({ quantity, stockVersion: product.stockVersion }),
          });
          continue;
        }

        const nextTags = productTags(product);
        const patch = {
          ...product,
          tags: nextTags,
        };

        if (bulkAction === "material") patch.material = bulkActionValue.trim();
        if (bulkAction === "materials" || bulkAction === "dimensions" || bulkAction === "care" || bulkAction === "shipping") {
          patch.details = {...patch.details, [bulkAction]: bulkActionValue.trim()};
        }
        if (bulkAction === "colors" || bulkAction === "occasion") {
          if (bulkAction === "colors" && product.variantStock) throw new Error("Switch to shared stock before changing colours.");
          const items = [...new Set(parseList(bulkActionValue))];
          if (!items.length) throw new Error("Enter at least one value.");
          patch[bulkAction] = items;
        }
        if (bulkAction === "category") {
          patch.category = bulkActionValue.trim();
        }

        if (bulkAction === "collection") {
          patch.collection = bulkActionValue.trim();
        }

        if (bulkAction === "new") {
          patch.isNew = true;
          patch.tags = [...new Set([...nextTags, "New arrival"])];
        }

        if (bulkAction === "bridal") {
          patch.isBridalPreview = true;
          patch.tags = [...new Set([...nextTags, "Bridal preview"])];
        }

        if (bulkAction === "publish") {
          patch.status = "published";
        }

        if (bulkAction === "draft") {
          patch.status = "draft";
        }

        if ((bulkAction === "category" || bulkAction === "collection") && !bulkActionValue.trim()) {
          throw new Error("Enter a value for this bulk action.");
        }

        await readAdmin<Product>("/api/admin/products", {
          method: "POST",
          body: JSON.stringify(patch),
        });
      } catch (error) {
        failedIds.push(product.id);
        failures.push(`${product.name}: ${error instanceof Error ? error.message : "Update failed."}`);
      }
    }

    await readProducts();
    await readDashboard();
    await readAudit();
    setSelectedProductIds(failedIds);
    setBulkBusy(false);
    invalidateCatalog("");
    setProductMessage(failures.length
      ? `Bulk action finished with ${failures.length} failure${failures.length === 1 ? "" : "s"}: ${failures.join(" ")}`
      : `Bulk action completed for ${selectedProducts.length} product${selectedProducts.length === 1 ? "" : "s"}.`);
  }

  function updateProductName(value: string) {
    setProductDraft((current) => {
      // An imported product's generated identity must survive a rename.
      const creating = routePath === "products/new";

      return {
        ...current,
        name: value,
        id: creating ? productIdFromName(value) : current.id,
      };
    });
  }

  function updateProductColor(index: number, value: string) {
    const colors = parseList(productDraft.colors);
    colors[index] = value;
    setProductDraft((current) => ({ ...current, colors: colors.join(", ") }));
  }

  function addProductColor() {
    const colors = parseList(productDraft.colors);
    setProductDraft((current) => ({ ...current, colors: [...colors, "#000000"].join(", ") }));
  }

  function removeProductColor(index: number) {
    const colors = parseList(productDraft.colors).filter((_, colorIndex) => colorIndex !== index);
    setProductDraft((current) => ({ ...current, colors: colors.join(", ") }));
  }

  function toggleProductTag(tag: string) {
    const tags = parseList(productDraft.tags);
    const nextTags = tags.includes(tag) ? tags.filter((item) => item !== tag) : [...tags, tag];

    setCustomProductTagError(null);
    setProductDraft((current) => ({
      ...current,
      tags: nextTags.join(", "),
      isNew: nextTags.includes("New arrival"),
      isBridalPreview: nextTags.includes("Bridal preview"),
    }));
  }

  function addProductTag() {
    const tag = customProductTag.trim().replace(/\s+/g, " ");

    if (!tag) {
      setCustomProductTagError("Enter a tag name first.");
      return;
    }

    const tags = parseList(productDraft.tags);

    if (tags.some((item) => item.toLowerCase() === tag.toLowerCase())) {
      setCustomProductTagError(`${tag} is already selected.`);
      return;
    }

    const nextTags = [...tags, tag];
    setProductDraft((current) => ({
      ...current,
      tags: nextTags.join(", "),
      isNew: nextTags.includes("New arrival"),
      isBridalPreview: nextTags.includes("Bridal preview"),
    }));
    setCustomProductTag("");
    setCustomProductTagError(null);
  }

  function setProductImages(images: string[]) {
    setProductDraft((current) => ({
      ...current,
      images,
      imageAlt: Object.fromEntries(Object.entries(current.imageAlt).filter(([url]) => images.includes(url))),
    }));
  }

  function removeProductImage(index: number) {
    const images = productDraft.images.filter((_, imageIndex) => imageIndex !== index);
    setProductImages(images);
    setProductImageError(null);
  }

  function makePrimaryProductImage(index: number) {
    const images = [...productDraft.images];
    const [image] = images.splice(index, 1);

    if (!image) return;

    setProductImages([image, ...images]);
    setProductImageError(null);
  }

  function moveProductImage(index: number, direction: -1 | 1) {
    const images = [...productDraft.images];
    const nextIndex = index + direction;

    if (nextIndex < 0 || nextIndex >= images.length) return;

    [images[index], images[nextIndex]] = [images[nextIndex], images[index]];
    setProductImages(images);
    setProductImageError(null);
  }

  async function uploadAdminImages(files: File[]) {
    if (!isAuthenticated) {
      throw new Error("Sign in again to upload images.");
    }

    const nonImageFile = files.find((file) => !file.type.startsWith("image/"));
    if (nonImageFile) {
      throw new Error(`${nonImageFile.name} is not an image file.`);
    }

    const oversizedFile = files.find((file) => file.size > maxAdminImageUploadBytes);
    if (oversizedFile) {
      throw new Error(`${oversizedFile.name} is larger than 8 MB.`);
    }

    const uploadedUrls: string[] = [];

    for (const file of files) {
      const data = await fileToDataUrl(file);
      const payload = await readAdmin<AdminMediaUpload>("/api/admin/media/upload", {
        method: "POST",
        body: JSON.stringify({
          fileName: file.name,
          contentType: file.type || "application/octet-stream",
          data,
        }),
      });

      uploadedUrls.push(payload.data.url);
    }

    return uploadedUrls;
  }

  async function uploadProductImages(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";

    await uploadProductImageFiles(files);
  }

  async function uploadProductImageFiles(files: File[]) {
    const imageFiles = files.filter((file) => file.type.startsWith("image/"));

    if (!files.length) {
      return;
    }

    if (imageFiles.length !== files.length) {
      setProductImageError("Only image files can be uploaded.");
      return;
    }

    setIsUploadingImages(true);
    setProductMessage(null);
    setProductImageError(null);

    try {
      const uploadedUrls = await uploadAdminImages(imageFiles);

      setProductDraft((current) => ({
        ...current,
        images: [...new Set([...current.images, ...uploadedUrls])],
      }));
      setProductMessage(`${uploadedUrls.length} image${uploadedUrls.length === 1 ? "" : "s"} uploaded to Cloudinary. Save the product to keep the update.`);
    } catch (error) {
      setProductImageError(error instanceof Error ? error.message : "Image upload failed.");
    } finally {
      setIsUploadingImages(false);
    }
  }

  function dropProductImages(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();

    if (isUploadingImages) {
      return;
    }

    void uploadProductImageFiles(Array.from(event.dataTransfer.files));
  }

  async function uploadCollectionImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) {
      return;
    }

    setIsUploadingCollectionImage(true);
    setCollectionMessage(null);

    try {
      const [uploadedUrl] = await uploadAdminImages([file]);
      setCollectionDraft((current) => ({ ...current, image: uploadedUrl }));
      setCollectionMessage("Collection image uploaded to Cloudinary. Save the collection to publish the update.");
    } catch (error) {
      setCollectionMessage(error instanceof Error ? error.message : "Collection image upload failed.");
    } finally {
      setIsUploadingCollectionImage(false);
    }
  }

  async function uploadCategoryImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) {
      return;
    }

    setIsUploadingCategoryImage(true);
    setCategoryMessage(null);

    try {
      const [uploadedUrl] = await uploadAdminImages([file]);
      setCategoryDraft((current) => ({ ...current, image: uploadedUrl }));
      setCategoryMessage("Category image uploaded to Cloudinary. Save the category to publish the update.");
    } catch (error) {
      setCategoryMessage(error instanceof Error ? error.message : "Category image upload failed.");
    } finally {
      setIsUploadingCategoryImage(false);
    }
  }

  async function updateInventory({ id: productId, stockVersion }: Product) {
    const quantity = Number(inventoryDrafts[productId]);

    if (!Number.isInteger(quantity) || quantity < 0) {
      setProductMessage("Inventory must be a whole number.");
      return;
    }

    try {
      const payload = await readAdmin<Product>(`/api/admin/products/${encodeURIComponent(productId)}/inventory`, {
        method: "PATCH",
        body: JSON.stringify({ quantity, stockVersion }),
      });
      setProductMessage(`${payload.data.name} inventory updated to ${payload.data.stock}.`);
      await readProducts();
      await readDashboard();
      await readAudit();
    } catch (error) {
      setProductMessage(error instanceof Error ? error.message : "Inventory update failed.");
    }
  }

  async function readOrders(filters = orderFilters, nextPage = orderPage) {
    if (!isAuthenticated) {
      return;
    }

    setIsLoadingOrders(true);
    setOrdersMessage(null);

    const requestId = ++ordersRequestId.current;
    const query = new URLSearchParams({ limit: "25", offset: String((nextPage - 1) * 25) });
    for (const [key, value] of Object.entries(filters)) { if (value) query.set(key, value); }

    try {
      const payload = await readAdmin<Order[]>(`/api/admin/orders?${query.toString()}`);
      if (requestId !== ordersRequestId.current) return;
      setOrderPage(nextPage);
      setOrderFilters(filters);
      setOrders(payload.data);
      setOrdersTotal(payload.meta?.total ?? payload.data.length);
      if (!payload.data.length) {
        setOrdersMessage("No orders match this view yet.");
      }
    } catch (error) {
      if (requestId !== ordersRequestId.current) return;
      setOrders([]);
      setOrdersTotal(0);
      setOrdersMessage(error instanceof Error ? error.message : "Orders are unavailable.");
    } finally {
      if (requestId === ordersRequestId.current) setIsLoadingOrders(false);
    }
  }

  async function readCustomers(nextPage = customerPage) {
    if (!isAuthenticated) {
      return;
    }

    setCustomersMessage(null);
    const query = new URLSearchParams({
      limit: String(productsPerPage),
      offset: String((nextPage - 1) * productsPerPage),
    });

    if (customerSearch.trim()) {
      query.set("q", customerSearch.trim());
    }

    try {
      const payload = await readAdmin<CustomerProfile[]>(`/api/admin/customers?${query.toString()}`);
      setCustomers(payload.data);
      setCustomersTotal(payload.meta?.total ?? payload.data.length);

      if (!payload.data.length) {
        setCustomersMessage("No customers match this view yet.");
      }
    } catch (error) {
      setCustomers([]);
      setCustomersTotal(0);
      setCustomersMessage(error instanceof Error ? error.message : "Customers are unavailable.");
    }
  }

  async function readCustomerDetail(id: string) {
    const seq = ++customerSequence.current;
    setCustomerLoading(true);
    setSelectedCustomer(null);
    try {
      const payload = await readAdmin<CustomerProfile>(`/api/admin/customers/${encodeURIComponent(id)}`);
      if (seq !== customerSequence.current) return;
      setSelectedCustomer(payload.data);
      setCustomersMessage(null);
    } catch (error) {
      if (seq !== customerSequence.current) return;
      setSelectedCustomer(null);
      setCustomersMessage(error instanceof Error ? error.message : "Customer detail is unavailable.");
    } finally { if (seq === customerSequence.current) setCustomerLoading(false); }
  }

  async function readNewsletterStats() {
    if (!isAuthenticated) {
      setNewsletterMessage("Sign in again to continue.");
      return;
    }

    try {
      const payload = await readAdmin<NewsletterStats>("/api/admin/newsletter/stats");
      setNewsletterStats(payload.data);
      setNewsletterMessage(null);
    } catch {
      setNewsletterMessage("Newsletter stats are unavailable.");
    }
  }

  function syncNewsletterHtml(nextHtml: string) {
    setHtml(nextHtml);
    setText(plainTextFromHtml(nextHtml));
  }

  function runNewsletterCommand(command: string, value?: string) {
    newsletterEditorRef.current?.focus();
    document.execCommand(command, false, value);

    if (newsletterEditorRef.current) {
      syncNewsletterHtml(newsletterEditorRef.current.innerHTML);
    }
  }

  function addNewsletterLink() {
    const url = window.prompt("Paste link URL");

    if (!url?.trim()) {
      return;
    }

    runNewsletterCommand("createLink", url.trim());
  }

  function handleNewsletterEditorInput() {
    if (newsletterEditorRef.current) {
      syncNewsletterHtml(newsletterEditorRef.current.innerHTML);
    }
  }

  function handleNewsletterPaste(event: ClipboardEvent<HTMLDivElement>) {
    event.preventDefault();
    const pastedText = event.clipboardData.getData("text/plain");

    if (!pastedText) {
      return;
    }

    document.execCommand("insertText", false, pastedText);
    handleNewsletterEditorInput();
  }

  function insertNewsletterTemplate() {
    const template = `
      <h2>New from SEKANAE</h2>
      <p>A considered edit of pieces for the season ahead.</p>
      <p><a href="https://sekanae.co/shop">Shop the latest arrivals</a></p>
    `.trim();

    syncNewsletterHtml(template);
  }

  async function sendNewsletter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!isAuthenticated) {
      setNewsletterMessage("Sign in again to continue.");
      return;
    }

    setIsSendingNewsletter(true);
    setNewsletterMessage(null);
    setCampaignResult(null);

    try {
      const payload = await readAdmin<NewsletterCampaign>("/api/admin/newsletter/campaigns/send", {
        method: "POST",
        body: JSON.stringify({
          subject,
          previewText: previewText || undefined,
          html,
          text: text.trim().length >= 20 ? text : undefined,
        }),
      });

      setCampaignResult(payload.data);
      setNewsletterMessage("Newsletter campaign sent.");
      await readNewsletterStats();
    } catch (error) {
      setNewsletterMessage(error instanceof Error ? error.message : "Newsletter send failed.");
    } finally {
      setIsSendingNewsletter(false);
    }
  }

  async function readContent() {
    if (!isAuthenticated) {
      return;
    }

    const query = new URLSearchParams({ limit: "80" });

    if (contentFilter) {
      query.set("status", contentFilter);
    }

    try {
      const payload = await readAdmin<ContentItem[]>(`/api/admin/content?${query.toString()}`);
      setContentItems(payload.data);
      setContentTotal(payload.meta?.total ?? payload.data.length);
      setContentMessage(payload.data.length ? null : "No content items match this view yet.");
    } catch (error) {
      setContentItems([]);
      setContentTotal(0);
      setContentMessage(error instanceof Error ? error.message : "Content planner is unavailable.");
    }
  }

  async function saveContent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setContentMessage(null);

    try {
      const payload = await readAdmin<ContentItem>("/api/admin/content", {
        method: "POST",
        body: JSON.stringify({
          id: contentDraft.id || undefined,
          title: contentDraft.title.trim(),
          contentType: contentDraft.contentType,
          channel: contentDraft.channel,
          status: contentDraft.status,
          publishAt: contentDraft.publishAt ? new Date(contentDraft.publishAt).toISOString() : undefined,
          owner: contentDraft.owner.trim() || undefined,
          brief: contentDraft.brief.trim() || undefined,
          ctaLabel: contentDraft.ctaLabel.trim() || undefined,
          ctaUrl: contentDraft.ctaUrl.trim() || undefined,
        }),
      });

      setContentDraft(contentToDraft(payload.data));
      setContentMessage(`${payload.data.title} has been saved.`);
      await readContent();
      await readAudit();
    } catch (error) {
      setContentMessage(error instanceof Error ? error.message : "Content save failed.");
    }
  }

  function editContent(item: ContentItem) {
    setContentDraft(contentToDraft(item));
    setContentMessage(`Editing ${item.title}.`);
    contentFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function updateContentItem(itemId: string, patch: Partial<Pick<ContentItem, "status">>) {
    try {
      await readAdmin<ContentItem>(`/api/admin/content/${encodeURIComponent(itemId)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      setContentMessage("Content item updated.");
      await readContent();
      await readAudit();
    } catch (error) {
      setContentMessage(error instanceof Error ? error.message : "Content update failed.");
    }
  }

  async function archiveContentItem(itemId: string) {
    try {
      await readAdmin<{ archived: boolean }>(`/api/admin/content/${encodeURIComponent(itemId)}`, {
        method: "DELETE",
      });
      setContentDraft((current) => current.id === itemId ? createContentDraft() : current);
      setContentMessage("Content item archived.");
      await readContent();
      await readAudit();
    } catch (error) {
      setContentMessage(error instanceof Error ? error.message : "Content archive failed.");
    }
  }

  async function readSettings() {
    if (!isAuthenticated) {
      return;
    }

    try {
      const [settingsPayload, healthPayload] = await Promise.all([
        readAdmin<StoreSettings>("/api/admin/settings"),
        readAdmin<SettingsHealth>("/api/admin/settings/health"),
      ]);
      setSettingsDraft({
        ...settingsPayload.data,
        exchangeRates: {
          ...defaultExchangeRates,
          ...settingsPayload.data.exchangeRates,
        },
      });
      setSettingsHealth(healthPayload.data);
      setSettingsMessage(null);
    } catch (error) {
      setSettingsDraft(null);
      setSettingsHealth(null);
      setSettingsMessage(error instanceof Error ? error.message : "Settings are unavailable.");
    }
  }

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!settingsDraft) {
      return;
    }

    try {
      const payload = await readAdmin<StoreSettings>("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({
          ...settingsDraft,
          defaultMarketCountry: settingsDraft.defaultMarketCountry.toUpperCase(),
          defaultShippingAmount: Number(settingsDraft.defaultShippingAmount),
          vatRate: Number(settingsDraft.vatRate),
          exchangeRates: Object.fromEntries(currencyOptions.map((currency) => [
            currency,
            Number(settingsDraft.exchangeRates?.[currency] ?? defaultExchangeRates[currency]),
          ])),
          storeContactEmail: settingsDraft.storeContactEmail || undefined,
        }),
      });
      setSettingsDraft(payload.data);
      setSettingsMessage("Store settings saved.");
      await readSettings();
      await readAudit();
    } catch (error) {
      setSettingsMessage(error instanceof Error ? error.message : "Settings save failed.");
    }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSecurityMessage(null);

    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setSecurityMessage("New password confirmation does not match.");
      return;
    }

    try {
      await readAdmin<{ changed: boolean }>("/api/admin/security/password", {
        method: "POST",
        body: JSON.stringify({
          currentPassword: passwordForm.currentPassword,
          newPassword: passwordForm.newPassword,
        }),
      });
      setPasswordForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setSecurityVersion((value) => value + 1);
      setSecurityMessage("Password changed. Other sessions and trusted browsers were revoked.");
      await readAudit();
    } catch (error) {
      setSecurityMessage(error instanceof Error ? error.message : "Password change failed.");
    }
  }

  async function readAudit() {
    if (!isAuthenticated || role !== "owner") {
      return;
    }

    try {
      const payload = await readAdmin<AuditLog[]>("/api/admin/audit?limit=80");
      setAuditLogs(payload.data);
      setAuditMessage(payload.data.length ? null : "No audit events have been recorded yet.");
    } catch (error) {
      setAuditLogs([]);
      setAuditMessage(error instanceof Error ? error.message : "Audit logs are unavailable.");
    }
  }

  function showQueue(filter: Partial<OrderFilters>) {
    const next = { ...emptyOrderFilters, ...filter };
    setOrderFilters(next);
    void readOrders(next, 1);
    navigate(adminBase + "/orders");
  }

  function showProducts(view: keyof DashboardData["metrics"]["catalog"] | "low") {
    setProductSearch("");
    setProductCategoryFilter("");
    setProductStatusFilter(view === "draft" ? "draft" : "published");
    setProductStockFilter(view === "available" ? "available" : view === "soldOut" ? "out" : view === "low" ? "low" : "");
    setShowArchivedProducts(view === "archived");
    setProductPage(1);
    void readProducts();
    navigate(adminBase + "/products");
  }

  async function markHoldingPage(planned: boolean) {
    setSavingHold(true);
    try {
      await readAdmin("/api/admin/dashboard/holding-page", { method: "PUT", body: JSON.stringify({ planned }) });
      invalidateCatalog("");
      await readDashboard();
      void readAudit();
    } catch (error) {
      setDashboardMessage(error instanceof Error ? error.message : "Refresh and try again.");
    } finally {
      setSavingHold(false);
    }
  }

  function renderDashboard() {
    const metrics = dashboardData?.metrics;
    const dashboardMetrics = [
      {
        label: "Revenue",
        value: metrics ? currencyTotals(metrics.revenue) : "-",
        note: "Paid, less confirmed refunds",
      },
      {
        label: "Orders",
        value: String(metrics?.orders ?? "-"),
        note: "All-time order count",
      },
      {
        label: "Customers",
        value: String(metrics?.customers ?? "-"),
        note: "Accounts, guests and subscribers",
      },
      {
        label: "Subscribers",
        value: String(metrics?.newsletterSubscribers ?? "-"),
        note: "Newsletter-ready audience",
      },
    ];

    return (
      <>
        {!!metrics?.unresolved && <p className="admin-status" role="alert">
          {metrics.unresolved} payment {metrics.unresolved === 1 ? "issue needs" : "issues need"} review.{" "}
          <a href="#shop-operations">Check payments before dispatch</a>
        </p>}
        <section className="studio-queues" aria-label="Work queues">
          <button onClick={() => showQueue({status:"paid",paymentStatus:"paid",refund:"exclude_pending"})}><strong>{metrics?.queues?.awaiting ?? "—"}</strong>Awaiting processing</button>
          <button onClick={() => showQueue({status:"processing",paymentStatus:"paid",refund:"exclude_pending"})}><strong>{metrics?.queues?.shipping ?? "—"}</strong>Ready to ship</button>
          <button onClick={() => showQueue({paymentStatus:"unpaid"})}><strong>{metrics?.queues?.unpaid ?? "—"}</strong>Unpaid orders</button>
          <Link to={adminBase + "/concierge?waiting"}><strong>{metrics?.queues?.replies ?? "—"}</strong>Awaiting a reply</Link>
          <button onClick={() => showProducts("low")}><strong>{metrics?.lowStock ?? "—"}</strong>Low stock</button>
        </section>
        <section className="admin-metrics">
          {dashboardMetrics.map((metric) => (
            <article key={metric.label}>
              <p>{metric.label}</p>
              <strong>{metric.value}</strong>
              <span>{metric.note}</span>
            </article>
          ))}
        </section>
        {dashboardMessage && <p className="admin-status">{dashboardMessage}</p>}
        <section className="admin-dashboard-widgets">
          <article className="admin-panel">
            <div className="panel-heading">
              <h2>Recent Orders</h2>
              <Link className="admin-button-link" to={`${adminBase}/orders`}>Open orders</Link>
            </div>
            <div className="admin-widget-list">
              {(dashboardData?.recentOrders ?? []).map((order) => (
                <button key={order.id} type="button" onClick={() => {
                  openOrder(order.id);
                }}>
                  <span>
                    <strong>{order.customerName}</strong>
                    <small>#{order.id.slice(0,8)} · {formatDate(order.createdAt)}</small>
                  </span>
                  <span>{formatCurrencyAmount(order.total, order.currency)}</span>
                  <em>{order.paymentStatus === "refunded" ? "Refunded" : labelize(order.status)}</em>
                </button>
              ))}
              {!dashboardData?.recentOrders.length && <p className="admin-empty">No orders yet.</p>}
            </div>
          </article>
          <article className="admin-panel">
            <div className="panel-heading">
              <h2>Low Inventory</h2>
              <Link className="admin-button-link" to={`${adminBase}/products`}>Open products</Link>
            </div>
            <div className="admin-widget-list admin-inventory-watch">
              {(dashboardData?.lowInventory ?? []).map((product) => (
                <Link key={product.id} to={`${adminBase}/products/${encodeURIComponent(product.id)}`}>
                  <span>
                    <strong>{product.name}</strong>
                    <small>{product.category}</small>
                  </span>
                  <em>{product.stock} left</em>
                </Link>
              ))}
              {!dashboardData?.lowInventory.length && <p className="admin-empty">Inventory looks healthy.</p>}
            </div>
          </article>
          <article className="admin-panel">
            <div className="panel-heading">
              <h2>Storefront</h2>
              <button type="button" onClick={() => { void readDashboard(); void readProducts(); }}>Refresh</button>
            </div>
            <p className="studio-public-count" role="status">
              {publicCount === undefined ? "Checking shop…" : publicCount === null ? "Shop check unavailable. Refresh to retry." :
                publicCount === 0 ? (metrics?.plannedHold && !metrics.catalog?.published ? "Planned holding page." : "The public shop is empty.") :
                publicCount + (publicCount === 1 ? " product visible" : " products visible") + " in the shop."}
              {typeof publicCount === "number" && metrics?.catalog && metrics.catalog.published !== publicCount && " Published count differs. Refresh to verify."}
            </p>
            {metrics?.catalog && <div className="studio-catalog">
              {publicCount === 0 && !metrics.catalog.published && <>
                <p>Coming soon changes the storefront headline and pauses empty shop alerts until you publish a product.</p>
                <button type="button" disabled={savingHold} onClick={() => void markHoldingPage(!metrics.plannedHold)}>
                  {metrics.plannedHold ? "Turn off coming soon" : "Show coming soon"}
                </button>
              </>}
              {!metrics.catalog.available && !metrics.plannedHold && <p role="status">No published products are in stock. Check drafts, archives and inventory.</p>}
              {(["available","published","draft","soldOut","archived"] as const).map(view =>
                <button type="button" key={view} onClick={() => showProducts(view)}>
                  {view === "available" ? "Available to buy" : view === "soldOut" ? "Sold out" : labelize(view)}
                  <strong>{metrics.catalog[view]}</strong>
                </button>)}
              <a href="/shop" target="_blank" rel="noreferrer">Preview shop ↗</a>
            </div>}
          </article>
        </section>
        <Operations request={readAdmin} onChange={() => { void readDashboard(); void readProducts(); }} />
        {role === "owner" && <EmailDeliveryPanel request={readAdmin} adminBase={adminBase} />}
      </>
    );
  }

  function renderProductsList() {
    if (showArchivedProducts) return <ArchivedCatalogPanel kind="products" request={readAdmin}
      onBack={() => { setShowArchivedProducts(false); void readProducts(); }}
      onRestored={async (id) => { invalidateCatalog(id); await readProducts(); await readDashboard(); await readAudit(); }} />;
    return (
      <section className="admin-grid admin-grid-wide">
        <article className="admin-panel admin-panel-wide">
          <div className="panel-heading">
            <div>
              <h2>Product Catalog</h2>
              <p className="admin-status admin-status-tight">
                Showing {visibleProducts.length} of {filteredProducts.length} matching active products
              </p>
            </div>
            <button type="button" onClick={() => { setSelectedProductIds([]); setShowArchivedProducts(true); }}>Archived products</button>
            <Link className="admin-button-link" to={`${adminBase}/products/new`}>
              <PackagePlus size={16} /> New product
            </Link>
          </div>
          {lowStockProducts.length > 0 && (
            <div className="admin-low-stock-alert">
              <strong>{lowStockProducts.length} low-stock product{lowStockProducts.length === 1 ? "" : "s"}</strong>
              <span>{lowStockProducts.slice(0, 4).map((product) => `${product.name} (${product.stock})`).join(", ")}</span>
              <button type="button" onClick={() => setProductStockFilter("low")}>Review</button>
            </div>
          )}
          <CatalogReview products={adminProducts} base={adminBase} filter={productStatusFilter}
            onFilter={value => {
              setProductSearch(""); setProductCategoryFilter(""); setProductStockFilter("");
              setProductStatusFilter(value); setSelectedProductIds([]);
            }}
            save={async updates => {
              await readAdmin("/api/admin/products/draft-specs", { method: "PATCH", body: JSON.stringify(updates) });
            }}
            refresh={async () => {
              setSelectedProductIds([]);
              const refreshed = await readProducts();
              await readAudit();
              return Boolean(refreshed);
            }} />
          <div className="admin-product-tools">
            <label>
              Search products
              <input
                value={productSearch}
                onChange={(event) => setProductSearch(event.target.value)}
                placeholder="Search name, SKU, material, tag…"
              />
            </label>
            <CustomSelect
              label="Category"
              className="admin-custom-select admin-form-select"
              value={productCategoryFilter}
              onChange={setProductCategoryFilter}
              options={[{ label: "All categories", value: "" }, ...categoryOptions.map((category) => ({ label: category, value: category }))]}
            />
            <CustomSelect
              label="Stock"
              className="admin-custom-select admin-form-select"
              value={productStockFilter}
              onChange={(value) => setProductStockFilter(value as "" | "low" | "out" | "available")}
              options={[
                { label: "All stock", value: "" },
                { label: "In stock", value: "available" },
                { label: "Low stock", value: "low" },
                { label: "Out of stock", value: "out" },
              ]}
            />
            <CustomSelect
              label="Status"
              className="admin-custom-select admin-form-select"
              value={productStatusFilter}
              onChange={(value) => setProductStatusFilter(value as typeof productStatusFilter)}
              options={[
                { label: "All statuses", value: "" },
                ...Object.entries(reviewFilters).map(([value, label]) => ({ label: "Drafts · " + label.toLowerCase(), value })),
                { label: "Draft", value: "draft" },
                { label: "Published", value: "published" },
              ]}
            />
            <button
              type="button"
              onClick={() => {
                setProductSearch("");
                setProductCategoryFilter("");
                setProductStatusFilter("");
                setProductStockFilter("");
              }}
            >
              Clear filters
            </button>
          </div>
          <div className="studio-actions studio-import">
            {!selectedProductIds.length && <button type="button" disabled={!visibleProducts.length}
              className="admin-secondary-action" onClick={toggleVisibleProductSelection}>Select page</button>}
          </div>
          {selectedProductIds.length > 0 && <div className="admin-bulk-actions-panel">
            <div>
              <strong>{selectedProductIds.length} selected</strong>
              <button type="button" onClick={toggleVisibleProductSelection}>
                {visibleProducts.length && visibleProducts.every((product) => selectedProductIds.includes(product.id)) ? "Unselect page" : "Select page"}
              </button>
              <button type="button" onClick={() => setSelectedProductIds([])} disabled={!selectedProductIds.length}>Clear</button>
            </div>
            <CustomSelect
              label="Bulk action"
              className="admin-custom-select admin-form-select"
              value={bulkAction}
              onChange={(value) => {
                setBulkAction(value as typeof bulkAction);
                setBulkActionValue("");
              }}
              options={[
                { label: "Choose action", value: "" },
                { label: "Change category", value: "category" },
                { label: "Change collection", value: "collection" },
                { label: "Set stock", value: "stock" },
                { label: "Set material", value: "material" },
                { label: "Set material details", value: "materials" },
                { label: "Replace colours", value: "colors" },
                { label: "Replace occasions", value: "occasion" },
                { label: "Set dimensions", value: "dimensions" },
                { label: "Set care instructions", value: "care" },
                { label: "Set shipping details", value: "shipping" },
                { label: "Mark new arrival", value: "new" },
                { label: "Mark bridal preview", value: "bridal" },
                { label: "Publish selected", value: "publish" },
                { label: "Move to draft", value: "draft" },
                { label: "Archive selected", value: "archive" },
              ]}
            />
            {needsBulkValue && (
              <label>
                Value
                <input
                  type={bulkAction === "stock" ? "number" : "text"}
                  min={bulkAction === "stock" ? 0 : undefined}
                  value={bulkActionValue}
                  onChange={(event) => setBulkActionValue(event.target.value)}
                  placeholder={bulkAction === "colors" || bulkAction === "occasion" ? "Comma-separated values" : "New value"}
                />
              </label>
            )}
            <button type="button" onClick={runBulkProductAction} disabled={bulkBusy || !selectedProductIds.length || !bulkAction}>
              Apply
            </button>
          </div>}
          <DraftPhotos products={adminProducts} upload={uploadAdminImages}
            save={(product, images) => readAdmin("/api/admin/products/" + encodeURIComponent(product.id) + "/draft-photos", {
              method: "PATCH", body: JSON.stringify({ sku: product.sku, version: product.stockVersion, images }),
            })}
            refresh={async () => { await readProducts(); await readAudit(); }} />
          <details className="studio-csv"><summary>Import products from CSV</summary>
          <BulkProductImportPanel
            products={adminProducts}
            request={readAdmin}
            uploadImages={uploadAdminImages}
            importProduct={(product) => readAdmin<Product>("/api/admin/products/import", {
              method: "POST", body: JSON.stringify(product),
            })}
            onImported={async () => {
              await readProducts();
              await readDashboard();
              await readAudit();
            }}
          />
          </details>
          <div className="admin-table admin-product-table">
            <div className="admin-table-head">
              <span>Select</span><span>Product</span><span>Status</span><span>Category</span><span>Inventory</span><span>Actions</span>
            </div>
            {visibleProducts.map((product) => (
              <div className="admin-row" key={product.id}>
                <span>
                  <input
                    type="checkbox"
                    checked={selectedProductIds.includes(product.id)}
                    onChange={() => toggleProductSelection(product.id)}
                    aria-label={`Select ${product.name}`}
                  />
                </span>
                <Link to={`${adminBase}/products/${encodeURIComponent(product.id)}`}>
                  {product.images[0] && <img src={product.images[0]} alt="" />}
                  <span>{product.name}{product.sku && <small className="studio-sku">{product.sku}</small>}</span>
                </Link>
                <span>
                  <span className={`admin-status-pill admin-status-pill-${product.status ?? "published"}`}>
                    {labelize(product.status ?? "published")}
                  </span>
                  {product.status === "draft" && (
                    <small>{isOnHold(product) ? "On hold" : publicationGaps(product).length ? publicationGaps(product).length + " missing" : "Ready"}</small>
                  )}
                </span>
                <span>{product.category}{product.stock <= lowStockThreshold ? <small>Low stock</small> : null}</span>
                <span className="admin-stock-control">
                  <input
                    type="number"
                    min="0"
                    value={inventoryDrafts[product.id] ?? String(product.stock)}
                    onChange={(event) => setInventoryDrafts((current) => ({
                      ...current,
                      [product.id]: event.target.value,
                    }))}
                    aria-label={`${product.name} inventory`}
                  />
                  <button type="button" aria-label={"Update stock for " + product.name} onClick={() => updateInventory(product)}>Update</button>
                </span>
                <span className="admin-row-actions">
                  <Link className="admin-inline-button" to={`${adminBase}/products/${encodeURIComponent(product.id)}`}>
                    <Eye size={14} /> View
                  </Link>
                  <Link className="admin-inline-button" aria-label={"Edit " + product.name} to={`${adminBase}/products/${encodeURIComponent(product.id)}/edit`}>
                    Edit
                  </Link>
                  <button className="admin-danger" type="button" onClick={() => archiveProduct(product.id)}>
                    <Trash2 size={14} /> Archive
                  </button>
                </span>
              </div>
            ))}
          </div>
          <div className="admin-pagination">
            <button type="button" disabled={productPage === 1} onClick={() => setProductPage((page) => Math.max(1, page - 1))}>
              Previous
            </button>
            <span>Page {productPage} of {productPageCount}</span>
            <button type="button" disabled={productPage === productPageCount} onClick={() => setProductPage((page) => Math.min(productPageCount, page + 1))}>
              Next
            </button>
          </div>
          {productMessage && <p role="status" className="admin-status">{productMessage}</p>}
        </article>
      </section>
    );
  }

  function renderProductDetail() {
    if (!selectedProduct) {
      return (
        <section className="admin-panel">
          <h2>Product not found</h2>
          <p className="admin-empty">This product is not available in the loaded catalog.</p>
          <Link className="admin-button-link" to={`${adminBase}/products`}>Back to products</Link>
        </section>
      );
    }

    return (
      <section className="admin-panel admin-product-detail">
        <div className="panel-heading">
          <div>
            <h2>{selectedProduct.name}</h2>
            <p className="admin-status admin-status-tight">
              {selectedProduct.collection} / {selectedProduct.category} / {labelize(selectedProduct.status ?? "published")}
            </p>
          </div>
          <div className="admin-row-actions">
            <Link className="admin-inline-button" to={`${adminBase}/products/${encodeURIComponent(selectedProduct.id)}/edit`}>Edit</Link>
            <button className="admin-danger" type="button" onClick={() => archiveProduct(selectedProduct.id)}>
              <Trash2 size={14} /> Archive
            </button>
          </div>
        </div>
        <ProductReadiness product={selectedProduct} />
        <div className="admin-product-detail-grid">
          {selectedProduct.images[0] ? <img src={selectedProduct.images[0]} alt={selectedProduct.imageAlt?.[selectedProduct.images[0]] || selectedProduct.name} /> :
            <div className="admin-media-empty">No product photos yet.</div>}
          <div className="admin-product-facts">
            <span><strong>SKU</strong>{selectedProduct.sku || "Unassigned"}</span>
            <span><strong>Price</strong>{formatMoney(selectedProduct.price, "EUR")}</span>
            <span><strong>Stock</strong>{selectedProduct.stock}</span>
            <span><strong>Material</strong>{selectedProduct.material}</span>
            <span><strong>Rating</strong>{selectedProduct.rating} / 5 ({selectedProduct.reviews} reviews)</span>
            <span>
              <strong>Colors</strong>
              <span className="admin-inline-swatches">
                {selectedProduct.colors.map((color) => (
                  <i key={color} className={colorSwatchClass(color)} style={colorSwatchStyle(color)} title={color} />
                ))}
              </span>
            </span>
            <span><strong>Occasions</strong>{selectedProduct.occasion.join(", ")}</span>
            <span><strong>Tags</strong>{productTags(selectedProduct).join(", ") || "-"}</span>
          </div>
        </div>
        <div className="admin-product-copy">
          <p>{selectedProduct.description}</p>
          <dl>
            <div><dt>Materials</dt><dd>{selectedProduct.details.materials}</dd></div>
            <div><dt>Dimensions</dt><dd>{selectedProduct.details.dimensions.trim() || "Not provided"}</dd></div>
            <div><dt>Care</dt><dd>{selectedProduct.details.care}</dd></div>
            <div><dt>Shipping</dt><dd>{selectedProduct.details.shipping}</dd></div>
          </dl>
        </div>
        {productMessage && <p role="status" className="admin-status">{productMessage}</p>}
      </section>
    );
  }

  function renderProductForm(formTitle: string) {
    const publishing = productDraft.status === "published";
    const previewProduct = draftToProduct(productDraft);
    const sku = productSkuSchema.safeParse(productDraft.sku);
    return (
      <section className="admin-panel admin-panel-wide">
        <div className="panel-heading">
          <h2>{formTitle}</h2>
          <Link className="admin-button-link" to={`${adminBase}/products`}>Back to products</Link>
        </div>
        <div className="studio-save">
          <div><strong>{productDraft.name || "Untitled product"}</strong><small role="status">{isSavingProduct ? "Saving…" : productMessage || (dirtyProduct ? "Unsaved changes" : labelize(productDraft.status))}</small></div>
          <button className="admin-secondary-action" onClick={() => preview.current?.showModal()}>Preview</button>
          <button type="submit" form="studio-product" disabled={isSavingProduct || isUploadingImages}>Save product</button>
        </div>
        <ProductReadiness product={previewProduct} />
        {createPortal(<dialog className="studio-preview" ref={preview} aria-label="Product preview">
          <div className="preview-header"><strong>Storefront preview · EUR</strong>
            <button className="secondary-button" type="button" onClick={() => preview.current?.close()}>Close preview</button>
          </div>
          <PreviewPiece product={{ ...previewProduct, variantStock: selectedProduct?.variantStock }} />
        </dialog>, document.body)}
        <form id="studio-product" className="admin-product-form admin-product-form-standalone" onSubmit={saveProduct}>
          <div className="admin-generated-summary">
            <span><strong>Product ID</strong>{previewProduct.id || "Generated after product name"}</span>
            <span><strong>Product URL</strong>{previewProduct.slug ? productPath(previewProduct.slug) : "Generated after product name"}</span>
          </div>

          <section className="admin-form-section">
            <div>
              <h3>Basic information</h3>
              <p>Name the product and place it in the storefront.</p>
            </div>
            <div className="admin-form-grid admin-form-grid-compact">
              <label>
                Product name
                <input value={productDraft.name} onChange={(event) => updateProductName(event.target.value)} required />
              </label>
              <label>
                SKU (optional)
                <input value={productDraft.sku} onChange={(event) => setProductDraft((current) => ({ ...current, sku: event.target.value }))}
                  maxLength={64} spellCheck={false} autoCapitalize="characters" aria-invalid={!sku.success} aria-describedby="sku-help" />
                <small id="sku-help">{sku.success ? "Use a unique code, including across archived products. Letters save in uppercase." : sku.error.issues[0].message}</small>
              </label>
              <CustomSelect
                label="Category"
                className="admin-custom-select admin-form-select"
                value={productDraft.category}
                onChange={(value) => setProductDraft((current) => ({ ...current, category: value }))}
                options={categoryOptions.length ? categoryOptions : fallbackCategories}
              />
              <CustomSelect
                label="Status"
                className="admin-custom-select admin-form-select"
                value={productDraft.status}
                onChange={(value) => setProductDraft((current) => ({ ...current, status: value as ProductDraft["status"] }))}
                options={[
                  { label: "Draft", value: "draft" },
                  { label: "Published", value: "published" },
                ]}
              />
              <label>
                Collection
                <input value={productDraft.collection} onChange={(event) => setProductDraft((current) => ({ ...current, collection: event.target.value }))} required />
              </label>
              <label>
                Material
                <input value={productDraft.material} onChange={(event) => setProductDraft((current) => ({ ...current, material: event.target.value }))} required={publishing} />
              </label>
            </div>
          </section>

          <section className="admin-form-section">
            <div>
              <h3>Pricing and inventory</h3>
              <p>Prices are entered in EUR and converted using market settings.</p>
            </div>
            <div className="admin-form-grid">
              <label>
                Base price (EUR)
                <input type="number" min="0" step="0.01" value={productDraft.price} onChange={(event) => setProductDraft((current) => ({ ...current, price: event.target.value }))} required />
              </label>
              <label>
                Stock
                <input type="number" min="0" step="1" value={productDraft.stock} onChange={(event) => setProductDraft((current) => ({ ...current, stock: event.target.value }))} required />
              </label>
            </div>
          </section>
          <details>
            <summary>Manual ratings and review count</summary>
            <div className="admin-form-grid">
              <label>
                Rating
                <input type="number" min="0" max="5" step="0.1" value={productDraft.rating} onChange={(event) => setProductDraft((current) => ({ ...current, rating: event.target.value }))} />
              </label>
              <label>
                Reviews
                <input type="number" min="0" step="1" value={productDraft.reviews} onChange={(event) => setProductDraft((current) => ({ ...current, reviews: event.target.value }))} />
              </label>
            </div>
          </details>

          <section className="admin-form-section">
            <div>
              <h3>Media</h3>
              <p>Drafts can be saved without photos. The first image becomes the storefront cover.</p>
              <p id="photo-alt-help">Describe what each photo shows, including the angle or detail. An empty field uses the product name.</p>
            </div>
            <div className="admin-form-stack">
              <div
                className="admin-media-manager"
                onDrop={dropProductImages}
                onDragOver={(event) => event.preventDefault()}
              >
                <div className="admin-media-dropzone">
                  <div>
                    <strong>{isUploadingImages ? "Uploading product photos" : "Drop product photos here"}</strong>
                    <span>{productDraft.images.length} image{productDraft.images.length === 1 ? "" : "s"} selected. Use the first image as the storefront cover.</span>
                  </div>
                  <button
                    className="admin-upload-button"
                    type="button"
                    onClick={() => productImageInputRef.current?.click()}
                    disabled={isUploadingImages}
                  >
                    <Upload size={15} aria-hidden="true" />
                    {isUploadingImages ? "Uploading" : "Select images"}
                  </button>
                  <input
                    ref={productImageInputRef}
                    className="admin-upload-file-input"
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={uploadProductImages}
                    disabled={isUploadingImages}
                  />
                </div>

                {productImageError && <p className="admin-inline-error" role="alert">{productImageError}</p>}

                {productDraft.images.length > 0 ? (
                  <div className="admin-image-preview-grid admin-product-media-grid">
                    {productDraft.images.map((image, index) => (
                      <figure key={image}>
                        <div className="admin-media-frame">
                          <img src={image} alt={productDraft.imageAlt[image] || productDraft.name} />
                          {index === 0 && <span className="admin-primary-badge"><Star size={13} /> Primary</span>}
                        </div>
                        <figcaption>
                          <label className="photo-alt-field">
                            Alt text for image {index + 1}
                            <textarea rows={3} maxLength={searchLimits.alt} value={productDraft.imageAlt[image] ?? ""}
                              placeholder={productDraft.name || "Describe this view"} aria-describedby="photo-alt-help"
                              onChange={event => {
                                const value = event.target.value;
                                setProductDraft(current => ({ ...current, imageAlt: { ...current.imageAlt, [image]: value } }));
                              }} />
                          </label>
                          <div className="admin-media-actions">
                            {index !== 0 && (
                              <button type="button" aria-label={`Make image ${index + 1} primary`} onClick={() => makePrimaryProductImage(index)}>
                                <Star size={13} /> Primary
                              </button>
                            )}
                            <button type="button" onClick={() => moveProductImage(index, -1)} disabled={index === 0} aria-label={`Move image ${index + 1} up`}>
                              <ArrowUp size={13} />
                            </button>
                            <button type="button" onClick={() => moveProductImage(index, 1)} disabled={index === productDraft.images.length - 1} aria-label={`Move image ${index + 1} down`}>
                              <ArrowDown size={13} />
                            </button>
                            <button type="button" aria-label={`Remove image ${index + 1}`} onClick={() => removeProductImage(index)}>
                              <Trash2 size={13} /> Remove
                            </button>
                          </div>
                        </figcaption>
                      </figure>
                    ))}
                  </div>
                ) : (
                  <div className="admin-media-empty">
                    <PackagePlus size={20} aria-hidden="true" />
                    <span>No product photos yet.</span>
                  </div>
                )}
              </div>
            </div>
          </section>

          <section className="admin-form-section">
            <div>
              <h3>Options and tags</h3>
              <p>Add color choices, occasions, and merchandising labels.</p>
            </div>
            <div className="admin-form-stack">
              <div className="admin-control-group">
                Colors
                <div className="admin-color-editor">
                  {parseList(productDraft.colors).map((color, index) => (
                    <div className="admin-color-row" key={`product-color-${index}`}>
                      <input
                        type="color"
                        value={color.startsWith("#") && color.length === 7 ? color : "#000000"}
                        onChange={(event) => updateProductColor(index, event.target.value)}
                        aria-label={`Color ${index + 1}`}
                      />
                      <strong>{color}</strong>
                      <button type="button" onClick={() => removeProductColor(index)} disabled={publishing && parseList(productDraft.colors).length <= 1}>
                        Remove
                      </button>
                    </div>
                  ))}
                  <button type="button" onClick={addProductColor}>Add color</button>
                </div>
              </div>
              <label>
                Occasions
                <input
                  value={productDraft.occasion}
                  onChange={(event) => setProductDraft((current) => ({ ...current, occasion: event.target.value }))}
                  placeholder="Travel, Gift, Evening"
                  required={publishing}
                />
              </label>
              <div className="admin-control-group">
                Product tags
                <div className="admin-tag-manager">
                  <div className="admin-tag-picker" aria-label="Product tag options">
                    {tagOptions.map((tag) => (
                      <button
                        type="button"
                        key={tag}
                        className={parseList(productDraft.tags).includes(tag) ? "is-selected" : ""}
                        onClick={() => toggleProductTag(tag)}
                        aria-pressed={parseList(productDraft.tags).includes(tag)}
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                  <div className="admin-tag-composer">
                    <label>
                      Tag name
                      <input
                        value={customProductTag}
                        onChange={(event) => {
                          setCustomProductTag(event.target.value);
                          setCustomProductTagError(null);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            addProductTag();
                          }
                        }}
                        placeholder="Resort edit"
                      />
                    </label>
                    <button type="button" onClick={addProductTag}>
                      <PackagePlus size={16} aria-hidden="true" />
                      Create tag
                    </button>
                  </div>
                  {customProductTagError && (
                    <div className="admin-inline-error" role="alert">
                      {customProductTagError}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>

          <section className="admin-form-section">
            <div>
              <h3>Description and details</h3>
              <p>Copy shown on the product page.</p>
            </div>
            <div className="admin-form-grid admin-form-grid-details">
              <label className="admin-field-wide">
                Description
                <textarea value={productDraft.description} onChange={(event) => setProductDraft((current) => ({ ...current, description: event.target.value }))} required />
              </label>
              <label>
                Materials detail
                <textarea value={productDraft.detailsMaterials} onChange={(event) => setProductDraft((current) => ({ ...current, detailsMaterials: event.target.value }))} required={publishing} />
              </label>
              <label>
                Dimensions (optional)
                <textarea value={productDraft.detailsDimensions} onChange={(event) => setProductDraft((current) => ({ ...current, detailsDimensions: event.target.value }))} />
              </label>
              <label>
                Care
                <textarea value={productDraft.detailsCare} onChange={(event) => setProductDraft((current) => ({ ...current, detailsCare: event.target.value }))} required={publishing} />
              </label>
              <label>
                Shipping
                <textarea value={productDraft.detailsShipping} onChange={(event) => setProductDraft((current) => ({ ...current, detailsShipping: event.target.value }))} required={publishing} />
              </label>
            </div>
          </section>
          <ProductSearchFields draft={productDraft} product={previewProduct} saved={selectedProduct}
            urlError={productUrlError(productDraft, adminProducts, routePath === "products/new")}
            onChange={patch => setProductDraft(current => ({ ...current, ...patch }))} />
        </form>
        {productMessage && <p role="status" className="admin-status">{productMessage}</p>}
      </section>
    );
  }

  function renderOrders() {
    return (
      <section className="studio-orders">
        {activeOrderId && <OrderDetail key={activeOrderId} id={activeOrderId} request={readAdmin}
          canFulfill={role !== "support"} canSync={role === "owner"}
          back={() => location.state?.fromOrders ? navigate(-1) : navigate(adminBase + "/orders", { replace: true })}
          refresh={() => { void readOrders(); void readDashboard(); void readAudit(); }} />}
        <div hidden={!!activeOrderId}>
        <article className="admin-panel">
          <div className="panel-heading">
            <h2>Orders</h2>
            <button type="button" onClick={() => void readOrders()} disabled={isLoadingOrders}>
              {isLoadingOrders ? "Refreshing" : "Refresh"}
            </button>
          </div>
          <OrderFiltersPanel filters={orderFilters} request={readAdmin} loading={isLoadingOrders}
            onApply={(filters) => { void readOrders(filters, 1); }} />
          <p className="admin-status">{ordersTotal} {ordersTotal === 1 ? "order" : "orders"} in this view</p>
          <div className="order-list admin-order-list">
            {orders.map((order) => (
              <div key={order.id}>
                <strong title={order.id}>#{order.id.slice(0, 8)}</strong>
                <span>{order.customer.name}</span>
                <span>{formatCurrencyAmount(order.total, order.currency)}</span>
                <span className="studio-state"><strong>{order.status === "paid" ? order.paymentStatus === "refunded" ? "On hold" : "Awaiting processing" : labelize(order.status)}</strong><small>Payment · {labelize(order.paymentStatus)}</small></span>
                <button type="button" id={"open-" + order.id} aria-label={"Open order #" + order.id.slice(0,8)} onClick={() => openOrder(order.id)}>Open</button>
              </div>
            ))}
          </div>
          <div className="admin-bulk-actions admin-orders-pagination">
            <button type="button" disabled={isLoadingOrders || orderPage <= 1} onClick={() => void readOrders(orderFilters, orderPage - 1)}>Previous orders</button>
            <span>Page {orderPage} of {Math.max(1, Math.ceil(ordersTotal / 25))}</span>
            <button type="button" disabled={isLoadingOrders || orderPage * 25 >= ordersTotal} onClick={() => void readOrders(orderFilters, orderPage + 1)}>Next orders</button>
          </div>
          {ordersMessage && <p className="admin-status">{ordersMessage}</p>}
        </article>

        </div>
      </section>
    );
  }

  function renderCustomers() {
    return (
      <section className="admin-panel admin-panel-wide">
        <div className="panel-heading">
          <div>
            <h2>Customers</h2>
            <p className="admin-status admin-status-tight">
              Showing {customers.length} of {customersTotal} customer records
            </p>
          </div>
        </div>
        <form className="admin-filters" onSubmit={(event) => {
          event.preventDefault();
          setCustomerPage(1);
          void readCustomers(1);
        }}>
          <label>
            Search
            <input
              value={customerSearch}
              onChange={(event) => setCustomerSearch(event.target.value)}
              placeholder="Name, email, or phone"
            />
          </label>
          <button type="submit">Apply</button>
        </form>
        <div className="admin-table admin-customer-table">
          <table className="studio-customers" aria-label="Customers">
            <thead><tr>{["Customer","Account","Orders","Total spend","Newsletter","Actions"].map(header => <th key={header} scope="col">{header}</th>)}</tr></thead>
            <tbody>{customers.map((customer) => (
              <tr key={customer.id}>
                <th scope="row">
                  <Link to={adminBase + "/customers/" + customer.id}>
                    <span className="admin-avatar" aria-hidden="true">{(customer.name || customer.email).slice(0, 1).toUpperCase()}</span>
                    <span><strong>{customer.name || "Guest"}</strong><small>{customer.email}</small></span>
                  </Link>
                </th>
                <td data-label="Account">{customer.hasAccount ? "Registered" : "Guest"}
                  {customer.accountCreatedAt && <small>{formatDate(customer.accountCreatedAt)}</small>}</td>
                <td data-label="Orders">{customer.orderCount}</td>
                <td data-label="Total spend"><div>{currencyTotals(customer.spend)}</div></td>
                <td data-label="Newsletter">{customer.newsletterStatus ?? "No newsletter"}</td>
                <td><Link className="admin-button-link" aria-label={"View customer " + (customer.name || customer.email)} to={adminBase + "/customers/" + customer.id}>
                  <Eye size={14} /> View
                </Link></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <div className="admin-pagination">
          <button type="button" disabled={customerPage === 1} onClick={() => {
            const nextPage = Math.max(1, customerPage - 1);
            setCustomerPage(nextPage);
            void readCustomers(nextPage);
          }}>
            Previous
          </button>
          <span>Page {customerPage} of {customerPageCount}</span>
          <button type="button" disabled={customerPage === customerPageCount} onClick={() => {
            const nextPage = Math.min(customerPageCount, customerPage + 1);
            setCustomerPage(nextPage);
            void readCustomers(nextPage);
          }}>
            Next
          </button>
        </div>
        {customersMessage && <p className="admin-status">{customersMessage}</p>}
      </section>
    );
  }

  function renderCustomerDetail() {
    if (customerLoading || (selectedCustomer && selectedCustomer.id !== routeCustomerId)) return <p role="status">Loading customer…</p>;
    if (!selectedCustomer) {
      return (
        <section className="admin-panel">
          <h2>Customer not found</h2>
          <p className="admin-empty">{customersMessage ?? "This customer is not available."}</p>
          <Link className="admin-button-link" to={`${adminBase}/customers`}>Back to customers</Link>
        </section>
      );
    }

    return (
      <section className="admin-grid">
        <article className="admin-panel admin-customer-detail">
          <div className="panel-heading">
            <div>
              <h2>{selectedCustomer.name ?? "Customer"}</h2>
              <p className="admin-status admin-status-tight">{selectedCustomer.email}</p>
            </div>
            <Link className="admin-button-link" to={`${adminBase}/customers`}>Back to customers</Link>
          </div>
          <div className="admin-product-facts">
            <span><strong>Account</strong>{selectedCustomer.hasAccount ? "Registered" : "Guest / contact"}</span>
            <span><strong>Account created</strong>{selectedCustomer.accountCreatedAt ? formatDate(selectedCustomer.accountCreatedAt) : "-"}</span>
            <span><strong>Active sessions</strong>{selectedCustomer.activeSessionCount}</span>
            <span><strong>Orders</strong>{selectedCustomer.orderCount}</span>
            <span><strong>Total spend</strong>{currencyTotals(selectedCustomer.spend)}</span>
            <span><strong>Newsletter</strong>{selectedCustomer.newsletterStatus ?? "No newsletter"}</span>
            <span><strong>Source</strong>{selectedCustomer.newsletterSource ?? "Order/customer record"}</span>
            <span><strong>Phone</strong>{selectedCustomer.phone ?? "-"}</span>
            <span><strong>Last order</strong>{selectedCustomer.lastOrderAt ? formatDate(selectedCustomer.lastOrderAt) : "-"}</span>
          </div>
        </article>
        <article className="admin-panel">
          <div className="panel-heading">
            <h2>Order History</h2>
          </div>
          <div className="order-list admin-order-list">
            {(selectedCustomer.orders ?? []).map((order) => (
              <div key={order.id}>
                <strong title={order.id}>#{order.id.slice(0, 8)}</strong>
                <span>{formatDate(order.createdAt)}</span>
                <span>{formatCurrencyAmount(order.total, order.currency)}</span>
                <span className="studio-state"><strong>{order.status === "paid" ? order.paymentStatus === "refunded" ? "On hold" : "Awaiting processing" : labelize(order.status)}</strong><small>Payment · {labelize(order.paymentStatus)}</small></span>
                <button type="button" aria-label={"Open order #" + order.id.slice(0,8)} onClick={() => {
                  openOrder(order.id);
                }}>
                  Open
                </button>
              </div>
            ))}
          </div>
          {!selectedCustomer.orders?.length && <p className="admin-empty">No orders for this customer yet.</p>}
        </article>
      </section>
    );
  }

  function renderNewsletter() {
    return (
      <article className="admin-panel newsletter-admin-panel">
        <div className="panel-heading">
          <h2>Newsletter</h2>
          <button type="button" onClick={readNewsletterStats}><MailCheck size={16} /> Refresh</button>
        </div>
        <div className="newsletter-admin-stats">
          <span><strong>{newsletterStats?.subscribed ?? "-"}</strong> subscribed</span>
          <span><strong>{newsletterStats?.unsubscribed ?? "-"}</strong> unsubscribed</span>
          <span><strong>{newsletterStats?.campaigns ?? "-"}</strong> campaigns</span>
        </div>
        <form className="newsletter-admin-form" onSubmit={sendNewsletter}>
          <label>
            Subject
            <input
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              placeholder="New SEKANAE arrivals"
              required
            />
          </label>
          <label>
            Preview text
            <input
              value={previewText}
              onChange={(event) => setPreviewText(event.target.value)}
              placeholder="A short inbox preview"
            />
          </label>
          <div className="newsletter-editor-field">
            <div className="newsletter-editor-heading">
              <span>Email body</span>
              <button type="button" onClick={insertNewsletterTemplate}>Use starter layout</button>
            </div>
            <div className="newsletter-toolbar" aria-label="Email formatting toolbar">
              <button type="button" title="Heading" aria-label="Heading" onClick={() => runNewsletterCommand("formatBlock", "H2")}>
                <Heading2 size={16} />
              </button>
              <button type="button" title="Paragraph" aria-label="Paragraph" onClick={() => runNewsletterCommand("formatBlock", "P")}>
                <Pilcrow size={16} />
              </button>
              <button type="button" title="Bold" aria-label="Bold" onClick={() => runNewsletterCommand("bold")}>
                <Bold size={16} />
              </button>
              <button type="button" title="Italic" aria-label="Italic" onClick={() => runNewsletterCommand("italic")}>
                <Italic size={16} />
              </button>
              <button type="button" title="Bullet list" aria-label="Bullet list" onClick={() => runNewsletterCommand("insertUnorderedList")}>
                <List size={16} />
              </button>
              <button type="button" title="Numbered list" aria-label="Numbered list" onClick={() => runNewsletterCommand("insertOrderedList")}>
                <ListOrdered size={16} />
              </button>
              <button type="button" title="Add link" aria-label="Add link" onClick={addNewsletterLink}>
                <Link2 size={16} />
              </button>
              <button
                type="button"
                title="HTML source"
                aria-label="HTML source"
                aria-pressed={isNewsletterSourceMode}
                onClick={() => setIsNewsletterSourceMode((current) => !current)}
              >
                <Code2 size={16} />
              </button>
            </div>
            {isNewsletterSourceMode ? (
              <textarea
                value={html}
                onChange={(event) => syncNewsletterHtml(event.target.value)}
                required
              />
            ) : (
              <div
                ref={newsletterEditorRef}
                className="newsletter-wysiwyg"
                contentEditable
                role="textbox"
                aria-label="Email body"
                onInput={handleNewsletterEditorInput}
                onPaste={handleNewsletterPaste}
                suppressContentEditableWarning
                dangerouslySetInnerHTML={{ __html: html }}
              />
            )}
          </div>
          <label>
            Plain text fallback
            <textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </label>
          <div className="newsletter-preview">
            <span>Email preview</span>
            <div dangerouslySetInnerHTML={{ __html: html }} />
          </div>
          <button type="submit" disabled={isSendingNewsletter}>
            <Send size={16} /> {isSendingNewsletter ? "Sending" : "Send to subscribers"}
          </button>
        </form>
        {newsletterMessage && <p className="admin-status">{newsletterMessage}</p>}
        {campaignResult && (
          <div className="admin-status newsletter-send-result">
            <p>
              Campaign {campaignResult.id.slice(0, 8)}: {campaignResult.sentCount}/{campaignResult.recipientCount} sent,
              {" "}{campaignResult.failedCount} failed.
            </p>
            {campaignResult.failureReasons?.length ? (
              <ul>
                {campaignResult.failureReasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            ) : null}
          </div>
        )}
      </article>
    );
  }

  function renderCollections() {
    if (showArchivedCollections) return <ArchivedCatalogPanel kind="collections" request={readAdmin}
      onBack={() => { setShowArchivedCollections(false); void readCollections(); }}
      onRestored={async () => { invalidateCatalog(""); await readCollections(); await readAudit(); }} />;
    return (
      <section className="admin-grid admin-grid-wide">
        <article className="admin-panel">
          <div className="panel-heading">
            <div>
              <h2>Collections Manager</h2>
              <p className="admin-status admin-status-tight">Create landing groups, edit imagery, and control display order.</p>
            </div>
            <button type="button" onClick={() => setShowArchivedCollections(true)}>Archived collections</button>
            <button type="button" onClick={() => setCollectionDraft(createCollectionDraft())}>
              <PackagePlus size={16} /> New collection
            </button>
          </div>
          <form ref={collectionFormRef} className="admin-product-form admin-product-form-standalone" onSubmit={saveCollection}>
            <div className="admin-form-grid">
              <label>
                Collection ID
                <input
                  value={collectionDraft.id}
                  onChange={(event) => setCollectionDraft((current) => ({ ...current, id: event.target.value }))}
                  required
                />
              </label>
              <label>
                Title
                <input
                  value={collectionDraft.title}
                  onChange={(event) => setCollectionDraft((current) => ({ ...current, title: event.target.value }))}
                  required
                />
              </label>
              <label>
                CTA
                <input
                  value={collectionDraft.cta}
                  onChange={(event) => setCollectionDraft((current) => ({ ...current, cta: event.target.value }))}
                  required
                />
              </label>
              <label>
                Sort order
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={collectionDraft.sortOrder}
                  onChange={(event) => setCollectionDraft((current) => ({ ...current, sortOrder: event.target.value }))}
                />
              </label>
              <div className="admin-field-wide admin-form-stack">
                <div className="admin-media-upload">
                  <button
                    className="admin-upload-button"
                    type="button"
                    onClick={() => collectionImageInputRef.current?.click()}
                    disabled={isUploadingCollectionImage}
                  >
                    <Upload size={15} aria-hidden="true" />
                    {isUploadingCollectionImage ? "Uploading image" : collectionDraft.image ? "Replace image" : "Select image"}
                  </button>
                  <input
                    ref={collectionImageInputRef}
                    className="admin-upload-file-input"
                    type="file"
                    accept="image/*"
                    onChange={uploadCollectionImage}
                    disabled={isUploadingCollectionImage}
                  />
                  <span>{collectionDraft.image ? "Image uploaded" : "No image uploaded"}</span>
                </div>
                {collectionDraft.image && (
                  <figure className="admin-single-image-preview">
                    <img src={collectionDraft.image} alt={collectionDraft.title || "Collection preview"} />
                  </figure>
                )}
              </div>
              <label className="admin-field-wide">
                Description
                <textarea
                  value={collectionDraft.description}
                  onChange={(event) => setCollectionDraft((current) => ({ ...current, description: event.target.value }))}
                  required
                />
              </label>
            </div>
            <button type="submit">Save collection</button>
          </form>
          {collectionMessage && <p className="admin-status">{collectionMessage}</p>}
        </article>

        <article className="admin-panel admin-panel-wide">
          <div className="panel-heading">
            <h2>Active Collections</h2>
            <button type="button" onClick={readCollections}>Refresh</button>
          </div>
          <div className="admin-collection-grid">
            {collections.map((collection, index) => (
              <article key={collection.id}>
                <img src={collection.image} alt="" />
                <div>
                  <strong>{collection.title}</strong>
                  <p>{collection.description}</p>
                  <small>{collection.cta}</small>
                </div>
                <div className="admin-row-actions">
                  <button type="button" onClick={() => editCollection(collection, index)}>Edit</button>
                  <button className="admin-danger" type="button" onClick={() => archiveCollection(collection.id)}>
                    <Trash2 size={14} /> Archive
                  </button>
                </div>
              </article>
            ))}
            {!collections.length && <p className="admin-empty">No collections are available yet.</p>}
          </div>
        </article>

        <article className="admin-panel admin-panel-wide">
          <div className="panel-heading">
            <div>
              <h2>Categories</h2>
              <p className="admin-status admin-status-tight">Create category options for products, edit their display order, or archive unused categories.</p>
            </div>
            <button type="button" onClick={() => setCategoryDraft(createCategoryDraft())}>
              <PackagePlus size={16} /> New category
            </button>
          </div>
          <form ref={categoryFormRef} className="admin-product-form admin-product-form-standalone" onSubmit={saveCategory}>
            <div className="admin-form-grid admin-form-grid-compact">
              <label>
                Category name
                <input
                  value={categoryDraft.name}
                  onChange={(event) => setCategoryDraft((current) => ({ ...current, name: event.target.value }))}
                  placeholder="Jewelry"
                  required
                />
              </label>
              <label>
                Sort order
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={categoryDraft.sortOrder}
                  onChange={(event) => setCategoryDraft((current) => ({ ...current, sortOrder: event.target.value }))}
                />
              </label>
              <div className="admin-field-wide admin-form-stack">
                <div className="admin-media-upload">
                  <button
                    className="admin-upload-button"
                    type="button"
                    onClick={() => categoryImageInputRef.current?.click()}
                    disabled={isUploadingCategoryImage}
                  >
                    <Upload size={15} aria-hidden="true" />
                    {isUploadingCategoryImage ? "Uploading image" : categoryDraft.image ? "Replace image" : "Select image"}
                  </button>
                  <input
                    ref={categoryImageInputRef}
                    className="admin-upload-file-input"
                    type="file"
                    accept="image/*"
                    onChange={uploadCategoryImage}
                    disabled={isUploadingCategoryImage}
                  />
                  <span>{categoryDraft.image ? "Image uploaded" : "No image uploaded"}</span>
                </div>
                {categoryDraft.image && (
                  <figure className="admin-single-image-preview admin-single-image-preview-compact">
                    <img src={categoryDraft.image} alt={categoryDraft.name || "Category preview"} />
                  </figure>
                )}
              </div>
            </div>
            <button type="submit">Save category</button>
          </form>
          <div className="admin-category-list">
            {categories.map((category) => (
              <div key={category.id}>
                {category.image && <img src={category.image} alt="" />}
                <span>
                  <strong>{category.name}</strong>
                  <small>Sort {category.sortOrder}</small>
                </span>
                <span className="admin-row-actions">
                  <button type="button" onClick={() => editCategory(category)}>Edit</button>
                  <button className="admin-danger" type="button" onClick={() => archiveCategory(category.id)}>
                    <Trash2 size={14} /> Archive
                  </button>
                </span>
              </div>
            ))}
            {!categories.length && <p className="admin-empty">No categories are available yet.</p>}
          </div>
          {categoryMessage && <p className="admin-status">{categoryMessage}</p>}
        </article>
      </section>
    );
  }

  function renderConcierge() {
    return <ConciergePanel request={readAdmin} initial={location.search === "?waiting" ? "waiting" : ""}
      orders={email => showQueue({email})} onSaved={() => { void readDashboard(); void readAudit(); }} />;
  }

  function renderAuditLog(limit?: number) {
    const visibleLogs = typeof limit === "number" ? auditLogs.slice(0, limit) : auditLogs.filter(log =>
      [log.actorEmail, log.summary, log.entityType, log.entityId, log.action].join(" ").toLowerCase().includes(auditSearch.trim().toLowerCase()));

    return (
      <div className="admin-audit-list">
        {visibleLogs.map((log) => (
          <article key={log.id}>
            <time dateTime={log.createdAt}>{new Date(log.createdAt).toLocaleString()}</time>
            <strong>{log.summary}</strong>
            <small>{log.actorEmail || "System"} / {log.entityType}{log.entityId ? ` / ${log.entityId}` : ""}</small>
          </article>
        ))}
        {!visibleLogs.length && <p className="admin-empty">{auditMessage ?? (auditSearch ? "No matching events in recent history." : "No audit events have been recorded yet.")}</p>}
      </div>
    );
  }

  function renderSecurity() {
    return (
      <SecurityPanel key={securityVersion} request={readAdmin} role={role} email={account}
        onCodes={setRecoveryCodes} onUpdate={() => void readAudit()}
        onSignedOut={() => { notifySignOut("admin"); reset(); }}>
        <article className="admin-panel">
          <div className="panel-heading">
            <h2>Change password</h2>
          </div>
          <form className="admin-product-form admin-product-form-standalone" onSubmit={changePassword}>
            <div className="admin-form-grid admin-form-grid-compact">
              <label>
                Current password
                <input
                  type="password"
                  value={passwordForm.currentPassword}
                  onChange={(event) => setPasswordForm((current) => ({ ...current, currentPassword: event.target.value }))}
                  required
                />
              </label>
              <label>
                New password
                <input
                  type="password"
                  value={passwordForm.newPassword}
                  onChange={(event) => setPasswordForm((current) => ({ ...current, newPassword: event.target.value }))}
                  minLength={12}
                  required
                />
              </label>
              <label>
                Confirm password
                <input
                  type="password"
                  value={passwordForm.confirmPassword}
                  onChange={(event) => setPasswordForm((current) => ({ ...current, confirmPassword: event.target.value }))}
                  minLength={12}
                  required
                />
              </label>
            </div>
            <button type="submit"><KeyRound size={16} /> Change password</button>
          </form>
          {securityMessage && <p className="admin-status">{securityMessage}</p>}
        </article>
      </SecurityPanel>
    );
  }

  function renderSettings() {
    return (
      <section className="admin-grid admin-grid-wide">
        <PromoCodesPanel />
        <article className="admin-panel">
          <div className="panel-heading">
            <div>
              <h2>Store Settings</h2>
              <p className="admin-status admin-status-tight">Defaults used by checkout, tax, shipping, markets, and operational emails.</p>
            </div>
            <button type="button" onClick={readSettings}>Refresh</button>
          </div>
          {settingsDraft ? (
            <form className="admin-product-form admin-product-form-standalone" onSubmit={saveSettings}>
              <div className="admin-form-grid">
                <CustomSelect
                  label="Currency"
                  className="admin-custom-select"
                  value={settingsDraft.defaultCurrency}
                  onChange={(value) => setSettingsDraft((current) => current ? ({ ...current, defaultCurrency: value as CurrencyCode }) : current)}
                  options={currencyOptions.map((currency) => ({ label: currency, value: currency }))}
                />
                <label>
                  Market country
                  <input
                    value={settingsDraft.defaultMarketCountry}
                    maxLength={2}
                    onChange={(event) => setSettingsDraft((current) => current ? ({ ...current, defaultMarketCountry: event.target.value.toUpperCase() }) : current)}
                  />
                </label>
                <label>
                  Base shipping amount (EUR)
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={settingsDraft.defaultShippingAmount}
                    onChange={(event) => setSettingsDraft((current) => current ? ({ ...current, defaultShippingAmount: Number(event.target.value) }) : current)}
                  />
                </label>
                <label>
                  VAT rate
                  <input
                    type="number"
                    min="0"
                    max="1"
                    step="0.01"
                    value={settingsDraft.vatRate}
                    onChange={(event) => setSettingsDraft((current) => current ? ({ ...current, vatRate: Number(event.target.value) }) : current)}
                  />
                </label>
                {currencyOptions.map((currency) => (
                  <label key={currency}>
                    {currency} rate
                    <input
                      type="number"
                      min="0"
                      step={currency === "NGN" ? "1" : "0.0001"}
                      value={settingsDraft.exchangeRates?.[currency] ?? defaultExchangeRates[currency]}
                      onChange={(event) => setSettingsDraft((current) => current ? ({
                        ...current,
                        exchangeRates: {
                          ...defaultExchangeRates,
                          ...current.exchangeRates,
                          [currency]: Number(event.target.value),
                        },
                      }) : current)}
                    />
                  </label>
                ))}
                <label className="admin-field-wide">
                  Store contact email
                  <input
                    type="email"
                    value={settingsDraft.storeContactEmail ?? ""}
                    onChange={(event) => setSettingsDraft((current) => current ? ({ ...current, storeContactEmail: event.target.value }) : current)}
                  />
                </label>
                <label className="admin-field-wide">
                  API public URL
                  <input
                    value={settingsDraft.apiPublicUrl}
                    onChange={(event) => setSettingsDraft((current) => current ? ({ ...current, apiPublicUrl: event.target.value }) : current)}
                  />
                </label>
                <label className="admin-field-wide">
                  Web origin
                  <input
                    value={settingsDraft.webOrigin}
                    onChange={(event) => setSettingsDraft((current) => current ? ({ ...current, webOrigin: event.target.value }) : current)}
                  />
                </label>
              </div>
              <div className="admin-checkboxes">
                <label>
                  <input
                    type="checkbox"
                    checked={settingsDraft.vatIncluded}
                    onChange={(event) => setSettingsDraft((current) => current ? ({ ...current, vatIncluded: event.target.checked }) : current)}
                  />
                  Prices include VAT
                </label>
              </div>
              <button type="submit">Save settings</button>
            </form>
          ) : (
            <p className="admin-empty">Settings are loading.</p>
          )}
          {settingsMessage && <p className="admin-status">{settingsMessage}</p>}
        </article>

        <article className="admin-panel">
          <div className="panel-heading">
            <h2>Environment Health</h2>
          </div>
          <div className="admin-health-grid">
            {[
              ["Database", settingsHealth?.database],
              ["Stripe", settingsHealth?.stripe],
              ["Email", settingsHealth?.email],
              ["Media", settingsHealth?.media],
              ["Admin Email", settingsHealth?.adminEmail],
            ].map(([label, healthy]) => (
              <span key={String(label)} className={healthy ? "is-healthy" : "is-missing"}>
                <strong>{label}</strong>{healthy ? "Ready" : "Missing"}
              </span>
            ))}
          </div>
          {settingsHealth && (
            <p className="admin-status">
              API: {settingsHealth.apiPublicUrl}<br />
              Web: {settingsHealth.webOrigin}
            </p>
          )}
        </article>

        <article className="admin-panel">
          <h2>Staff and security</h2>
          <Link className="admin-button-link" to={adminBase + "/security"}>Account &amp; access</Link>
        </article>

        <article className="admin-panel">
          <div className="panel-heading">
            <h2>Recent Audit</h2>
            <Link className="admin-button-link" to={`${adminBase}/audit`}>Open audit</Link>
          </div>
          {renderAuditLog(6)}
        </article>
      </section>
    );
  }

  function renderAudit() {
    return (
      <section className="admin-panel admin-panel-wide">
        <div className="panel-heading">
          <div>
            <h2>Audit Log</h2>
            <p className="admin-status admin-status-tight">Recent sign-ins, staff access changes and store activity.</p>
          </div>
          <button type="button" onClick={readAudit}>Refresh</button>
        </div>
        <div className="admin-filters"><label>Search the latest 80 events<input type="search" value={auditSearch} onChange={event=>setAuditSearch(event.target.value)} placeholder="Staff email, action or record ID" /></label></div>
        {renderAuditLog()}
      </section>
    );
  }

  function renderContent() {
    const contentMetrics = [
      { label: "Planned", value: contentTotal, note: "Active content items" },
      { label: "Drafting", value: contentItems.filter((item) => item.status === "drafting").length, note: "Needs copy or assets" },
      { label: "Ready", value: contentItems.filter((item) => item.status === "ready").length, note: "Prepared for publishing" },
      { label: "Scheduled", value: contentItems.filter((item) => item.status === "scheduled").length, note: "Has a publish window" },
    ];

    return (
      <section className="admin-grid admin-grid-wide">
        <HeroEditor request={readAdmin} uploadImages={uploadAdminImages} onDirty={setDirtyHero} />
        <article className="admin-panel admin-panel-wide">
          <div className="panel-heading">
            <div>
              <h2>Content Planner</h2>
              <p className="admin-status admin-status-tight">Plan journal stories, homepage updates, newsletters, and social campaigns.</p>
            </div>
            <button type="button" onClick={readContent}>Refresh</button>
          </div>
          <section className="admin-metrics content-metrics">
            {contentMetrics.map((metric) => (
              <article key={metric.label}>
                <p>{metric.label}</p>
                <strong>{metric.value}</strong>
                <span>{metric.note}</span>
              </article>
            ))}
          </section>
          <form className="admin-filters" onSubmit={(event) => { event.preventDefault(); void readContent(); }}>
            <CustomSelect
              label="Status"
              className="admin-custom-select"
              value={contentFilter}
              onChange={(value) => setContentFilter(value as "" | ContentStatus)}
              options={[
                { label: "All", value: "" },
                ...contentStatuses.map((status) => ({ label: labelize(status), value: status })),
              ]}
            />
            <button type="submit">Apply</button>
          </form>
          <div className="content-board">
            {contentItems.map((item) => (
              <article className="content-card" key={item.id}>
                <div className="content-card-main">
                  <span className="content-eyebrow">{labelize(item.contentType)} / {labelize(item.channel)}</span>
                  <h3>{item.title}</h3>
                  <p>{item.brief || "No brief added yet."}</p>
                  <div className="content-meta">
                    <span>{item.publishAt ? formatDate(item.publishAt) : "No publish date"}</span>
                    <span>{item.owner || "Unassigned"}</span>
                    {item.ctaLabel && <span>{item.ctaLabel}</span>}
                  </div>
                </div>
                <div className="content-card-actions">
                  <CustomSelect
                    label="Status"
                    className="admin-custom-select content-status-select"
                    value={item.status === "archived" ? "idea" : item.status}
                    onChange={(value) => updateContentItem(item.id, { status: value as ContentStatus })}
                    options={contentStatuses.map((status) => ({ label: labelize(status), value: status }))}
                  />
                  <button type="button" onClick={() => editContent(item)}>
                    <Edit3 size={15} /> Edit
                  </button>
                  <button className="admin-danger" type="button" onClick={() => archiveContentItem(item.id)}>
                    <Trash2 size={15} /> Archive
                  </button>
                </div>
              </article>
            ))}
            {!contentItems.length && <p className="admin-empty">{contentMessage ?? "No content items match this view yet."}</p>}
          </div>
          {contentMessage && contentItems.length > 0 && <p className="admin-status">{contentMessage}</p>}
        </article>
        <article className="admin-panel">
          <div className="panel-heading">
            <div>
              <h2>{contentDraft.id ? "Edit Content" : "New Content"}</h2>
              <p className="admin-status admin-status-tight">Create the brief before it becomes a newsletter, image request, or journal post.</p>
            </div>
          </div>
          <form className="admin-product-form content-editor-form" ref={contentFormRef} onSubmit={saveContent}>
            <label>
              Title
              <input
                value={contentDraft.title}
                onChange={(event) => setContentDraft((current) => ({ ...current, title: event.target.value }))}
                placeholder="Summer travel edit"
                required
              />
            </label>
            <div className="admin-form-grid admin-form-grid-compact">
              <CustomSelect
                label="Type"
                className="admin-custom-select"
                value={contentDraft.contentType}
                onChange={(value) => setContentDraft((current) => ({ ...current, contentType: value as ContentType }))}
                options={contentTypes.map((type) => ({ label: labelize(type), value: type }))}
              />
              <CustomSelect
                label="Channel"
                className="admin-custom-select"
                value={contentDraft.channel}
                onChange={(value) => setContentDraft((current) => ({ ...current, channel: value as ContentChannel }))}
                options={contentChannels.map((channel) => ({ label: labelize(channel), value: channel }))}
              />
              <CustomSelect
                label="Status"
                className="admin-custom-select"
                value={contentDraft.status}
                onChange={(value) => setContentDraft((current) => ({ ...current, status: value as ContentStatus }))}
                options={contentStatuses.map((status) => ({ label: labelize(status), value: status }))}
              />
              <label>
                Publish date
                <input
                  type="datetime-local"
                  value={contentDraft.publishAt}
                  onChange={(event) => setContentDraft((current) => ({ ...current, publishAt: event.target.value }))}
                />
              </label>
            </div>
            <label>
              Owner
              <input
                value={contentDraft.owner}
                onChange={(event) => setContentDraft((current) => ({ ...current, owner: event.target.value }))}
                placeholder="Team member or creator"
              />
            </label>
            <label>
              Brief
              <textarea
                value={contentDraft.brief}
                onChange={(event) => setContentDraft((current) => ({ ...current, brief: event.target.value }))}
                placeholder="Goal, products to feature, assets needed, and notes for the final copy."
              />
            </label>
            <div className="admin-form-grid admin-form-grid-compact">
              <label>
                CTA label
                <input
                  value={contentDraft.ctaLabel}
                  onChange={(event) => setContentDraft((current) => ({ ...current, ctaLabel: event.target.value }))}
                  placeholder="Shop the edit"
                />
              </label>
              <label>
                CTA URL
                <input
                  type="url"
                  value={contentDraft.ctaUrl}
                  onChange={(event) => setContentDraft((current) => ({ ...current, ctaUrl: event.target.value }))}
                  placeholder="https://sekanae.co/shop"
                />
              </label>
            </div>
            <div className="admin-form-actions">
              <button type="submit">{contentDraft.id ? "Save content" : "Create content"}</button>
              <button type="button" className="admin-secondary-action" onClick={() => {
                setContentDraft(createContentDraft());
                setContentMessage(null);
              }}>
                Clear
              </button>
            </div>
          </form>
        </article>
      </section>
    );
  }

  function renderMarkets() {
    return (
      <article className="admin-panel">
        <h2>Markets and Readiness</h2>
        <div className="market-list">
          {["US", "UK", "EU", "Nigeria", "UAE", "Singapore"].map((market) => (
            <span key={market}><Sparkles size={14} /> {market}</span>
          ))}
        </div>
        <p>
          Next backend phase: connect tax rules, shipping zones, payment provider events,
          and customer profile tools as order volume grows.
        </p>
      </article>
    );
  }

  function renderRoute() {
    if (!canView(role,routePath.split("/")[0])) return <Navigate replace to={adminBase + "/" + landing(role)} />;
    if (routePath === "security") return renderSecurity();
    if (routePath === "dashboard") return renderDashboard();
    if (routePath === "products") return renderProductsList();
    if (routePath === "products/new") return renderProductForm("New Product");
    if (routePath.startsWith("products/") && routePath.endsWith("/edit")) {
      if (loadedProducts && !selectedProduct) return renderProductDetail();
      if (!selectedProduct || productDraft.id !== selectedProduct.id) return <p role="status">Loading product…</p>;
      return renderProductForm("Edit Product");
    }
    if (routePath.startsWith("products/")) return renderProductDetail();
    if (routePath === "orders") return renderOrders();
    if (routePath === "customers") return renderCustomers();
    if (routePath.startsWith("customers/")) return renderCustomerDetail();
    if (routePath === "collections") return renderCollections();
    if (routePath === "concierge") return renderConcierge();
    if (routePath === "newsletter") return renderNewsletter();
    if (routePath === "content") return renderContent();
    if (routePath === "markets") return renderMarkets();
    if (routePath === "settings") return renderSettings();
    if (routePath === "audit") return renderAudit();
    return renderDashboard();
  }

  if (isRestoringAdminSession) {
    return (
      <div className="admin-login-page">
        <section className="admin-login-panel">
          <p className="microcopy">Admin Studio</p>
          <h1>Checking access</h1>
          <p className="admin-status">Restoring your admin session.</p>
        </section>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="admin-login-page">
        <section className="admin-login-panel">
          <p className="microcopy">Admin Studio</p>
          <h1 ref={loginHeading} tabIndex={-1}>
            {challenge?.recovering ? "Replace authenticator" : usingRecovery ? "Recover access"
              : challenge?.setupKey ? "Activate account" : challenge ? "Verify sign-in" : "SEKANAE access"}
          </h1>
          <form onSubmit={submitAdminLogin}>
            <label>
              Email
              <input
                readOnly={!!challenge}
                type="email"
                value={loginEmail}
                onChange={(event) => setLoginEmail(event.target.value)}
                placeholder="admin@sekanae.co"
                autoComplete="username"
                required
              />
            </label>
            <label>
              Password
              <input
                type="password"
                readOnly={!!challenge}
                value={loginPassword}
                onChange={(event) => setLoginPassword(event.target.value)}
                placeholder="Enter password"
                autoComplete="current-password"
                required
              />
            </label>
            {challenge?.setupKey && !challenge.recovering && <label>Choose a new password<input type="password" autoComplete="new-password" minLength={12} required
              value={newPassword} onChange={event=>setNewPassword(event.target.value)} /></label>}
            {challenge?.recovering && (
              <p role="status">Your recovery code was used. Pair a new authenticator in this browser within ten minutes.
                Confirming replaces your old authenticator and all remaining recovery codes.</p>
            )}
            {usingRecovery ? (
              <>
                <p id="recovery-help">Have your new authenticator ready. Using a code signs you out everywhere
                  and removes all trusted browsers and passkeys.</p>
                <label>
                  Recovery code
                  <input type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false}
                    aria-describedby="recovery-help" maxLength={64} required value={recoveryCode}
                    onChange={(event) => setRecoveryCode(event.target.value)} />
                </label>
              </>
            ) : challenge && (
              <>
                <AuthenticatorFields setupKey={challenge.setupKey} code={code} onCode={setCode} />
                <TrustBrowserField checked={trustDevice} onChange={setTrustDevice} />
              </>
            )}
            <button type="submit" disabled={isLoggingIn}>
              {isLoggingIn ? "Checking access" : usingRecovery ? "Start recovery" : challenge?.recovering ? "Confirm replacement" : "Sign in"}
            </button>
            {!challenge?.setupKey && !usingRecovery && (
              <button type="button" className="studio-login-option" disabled={isLoggingIn || !loginPassword || !loginEmail}
                onClick={() => void signInWithPasskey()}>Use password and passkey</button>
            )}
            {!challenge?.setupKey && (
              <button className="studio-login-option" type="button" disabled={isLoggingIn}
                onClick={() => selectRecovery(!usingRecovery)}>
                {usingRecovery ? (challenge ? "Use authenticator" : "Back to sign in") : "Use a recovery code"}
              </button>
            )}
            {challenge && <button className="studio-login-option" type="button" disabled={isLoggingIn}
              onClick={clearLogin}>Start over</button>}
          </form>
          {loginMessage && <p role="alert" className="admin-status">{loginMessage}</p>}
        </section>
      </div>
    );
  }

  const navigation = (
      <nav aria-label="Studio sections" className="admin-sidebar">
        <Link className="admin-brand" to={adminBase}>SEKANAE</Link>
        {role === "owner" && <NavLink to={adminBase} end><BarChart3 size={18} /> Dashboard</NavLink>}
        {canView(role,"products") && <NavLink to={`${adminBase}/products`}><Boxes size={18} /> Products</NavLink>}
        {canView(role,"collections") && <NavLink to={`${adminBase}/collections`}><Layers3 size={18} /> Collections</NavLink>}
        {canView(role,"orders") && <NavLink to={`${adminBase}/orders`}><ClipboardList size={18} /> Orders</NavLink>}
        {canView(role,"customers") && <NavLink to={`${adminBase}/customers`}><Users size={18} /> Customers</NavLink>}
        {canView(role,"concierge") && <NavLink to={`${adminBase}/concierge`}><LifeBuoy size={18} /> Concierge</NavLink>}
        {canView(role,"newsletter") && <NavLink to={`${adminBase}/newsletter`}><MailCheck size={18} /> Newsletter</NavLink>}
        {canView(role,"content") && <NavLink to={`${adminBase}/content`}><Edit3 size={18} /> Content</NavLink>}
        {canView(role,"markets") && <NavLink to={`${adminBase}/markets`}><Globe2 size={18} /> Markets</NavLink>}
        {canView(role,"settings") && <NavLink to={`${adminBase}/settings`}><Settings size={18} /> Settings</NavLink>}
        {canView(role,"audit") && <NavLink to={`${adminBase}/audit`}><Activity size={18} /> Audit</NavLink>}
        <NavLink to={adminBase + "/security"}><KeyRound size={18} /> Account &amp; access</NavLink>
      </nav>
  );

  return (
    <div className="admin-page">
      {recoveryCodes && <RecoveryCodesDialog codes={recoveryCodes} onDismiss={() => setRecoveryCodes(undefined)} />}
      {navigation}
      <dialog ref={menu} className="studio-menu" aria-label="Studio menu">
        <button onClick={() => menu.current?.close()}>Close menu</button>
        <div onClick={event => { if ((event.target as HTMLElement).closest("a")) menu.current?.close(); }}>{navigation}</div>
        <button onClick={() => { menu.current?.close(); void signOut(); }}>Sign out</button>
      </dialog>
      <section className="admin-main">
        <header className="admin-topbar">
          <button className="studio-menu-toggle" aria-haspopup="dialog" onClick={() => menu.current?.showModal()}>Menu</button>
          <div>
            <p className="microcopy">Studio · {role}</p>
            <h1>{getPageTitle(routePath)}</h1>
          </div>
          <AdminGlobalSearch role={role} request={readAdmin} products={adminProducts} adminBase={adminBase} />
          {loginMessage && <p role="alert">{loginMessage}</p>}
          <button className="admin-sign-out" type="button" onClick={signOut}>
            Sign out
          </button>
        </header>
        {renderRoute()}
      </section>
    </div>
  );
}
