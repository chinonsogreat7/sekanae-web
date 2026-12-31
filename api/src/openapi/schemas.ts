const currencyValues = ["USD", "GBP", "EUR", "NGN", "AED"] as const;

const errorSchema = {
  type: "object",
  required: ["error"],
  properties: {
    error: {
      type: "object",
      required: ["code", "message"],
      properties: {
        code: { type: "string" },
        message: { type: "string" },
        details: { type: "object", additionalProperties: true },
      },
    },
  },
} as const;

const productSchema = {
  type: "object",
  required: [
    "id",
    "slug",
    "name",
    "category",
    "collection",
    "price",
    "colors",
    "material",
    "occasion",
    "images",
    "description",
    "details",
    "rating",
    "reviews",
    "stock",
  ],
  properties: {
    id: { type: "string" },
    slug: { type: "string" },
    seoTitle: { type: "string" },
    metaDescription: { type: "string" },
    imageAlt: { type: "object", additionalProperties: { type: "string" } },
    name: { type: "string" },
    category: { type: "string" },
    collection: { type: "string" },
    price: { type: "number", minimum: 0 },
    colors: { type: "array", items: { type: "string" } },
    material: { type: "string" },
    occasion: { type: "array", items: { type: "string" } },
    images: { type: "array", items: { type: "string", format: "uri" } },
    description: { type: "string" },
    details: {
      type: "object",
      required: ["materials", "dimensions", "care", "shipping"],
      properties: {
        materials: { type: "string" },
        dimensions: { type: "string", description: "Optional measurements. Use an empty string when unknown." },
        care: { type: "string" },
        shipping: { type: "string" },
      },
    },
    rating: { type: "number", minimum: 0, maximum: 5 },
    reviews: { type: "integer", minimum: 0 },
    variantStock:{type:"object",additionalProperties:{type:"integer",minimum:0}},
    stock: { type: "integer", minimum: 0 },
    stockVersion: { type: "string", minLength: 1, maxLength: 64 },
    tags: { type: "array", items: { type: "string" } },
    isNew: { type: "boolean" },
    isBridalPreview: { type: "boolean" },
    status: { type: "string", enum: ["draft", "published"] },
  },
} as const;

const collectionSchema = {
  type: "object",
  required: ["id", "title", "description", "image", "cta"],
  properties: {
    id: { type: "string" },
    title: { type: "string" },
    description: { type: "string" },
    image: { type: "string", format: "uri" },
    cta: { type: "string" },
  },
} as const;

const categorySchema = {
  type: "object",
  required: ["id", "name", "sortOrder"],
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    image: { type: "string", format: "uri" },
    sortOrder: { type: "integer", minimum: 0 },
  },
} as const;

const idParamsSchema = {
  type: "object",
  required: ["id"],
  properties: {
    id: { type: "string", minLength: 1 },
  },
} as const;

const productListMetaSchema = {
  type: "object",
  required: ["total", "limit", "offset", "categories", "colors", "materials", "occasions", "tags"],
  properties: {
    planned: { type: "boolean" },
    total: { type: "integer", minimum: 0 },
    limit: { type: "integer", minimum: 1 },
    offset: { type: "integer", minimum: 0 },
    categories: { type: "array", items: { type: "string" } },
    colors: { type: "array", items: { type: "string" } },
    materials: { type: "array", items: { type: "string" } },
    occasions: { type: "array", items: { type: "string" } },
    tags: { type: "array", items: { type: "string" } },
  },
} as const;

const marketSettingsSchema = {
  type: "object",
  required: ["defaultCurrency", "defaultMarketCountry", "defaultShippingAmount", "vatRate", "vatIncluded", "exchangeRates"],
  properties: {
    defaultCurrency: { type: "string", enum: currencyValues },
    defaultMarketCountry: { type: "string", minLength: 2, maxLength: 2 },
    defaultShippingAmount: { type: "number", minimum: 0 },
    vatRate: { type: "number", minimum: 0, maximum: 1 },
    vatIncluded: { type: "boolean" },
    exchangeRates: {
      type: "object",
      required: [...currencyValues],
      properties: Object.fromEntries(currencyValues.map((currency) => [currency, { type: "number", minimum: 0 }])),
    },
  },
} as const;

const validatedCartItemSchema = {
  type: "object",
  required: [
    "productId",
    "slug",
    "name",
    "color",
    "quantity",
    "unitPrice",
    "lineTotal",
    "availableQuantity",
    "isAvailable",
  ],
  properties: {
    productId: { type: "string" },
    slug: { type: "string" },
    name: { type: "string" },
    color: { type: "string" },
    quantity: { type: "integer", minimum: 1 },
    unitPrice: { type: "number", minimum: 0 },
    lineTotal: { type: "number", minimum: 0 },
    availableQuantity: { type: "integer", minimum: 0 },
    isAvailable: { type: "boolean" },
    message: { type: "string" },
  },
} as const;

const addressSchema = {
  type: "object",
  required: ["line1", "city", "country"],
  properties: {
    line1: { type: "string", minLength: 1 },
    line2: { type: "string", minLength: 1 },
    city: { type: "string", minLength: 1 },
    region: { type: "string", minLength: 1 },
    postalCode: { type: "string", minLength: 1 },
    country: { type: "string", minLength: 2 },
  },
} as const;

const orderItemSchema = {
  type: "object",
  required: ["id", "productId", "slug", "name", "color", "quantity", "unitPrice", "lineTotal"],
  properties: {
    id: { type: "string" },
    productId: { type: "string" },
    slug: { type: "string" },
    name: { type: "string" },
    color: { type: "string" },
    quantity: { type: "integer", minimum: 1 },
    unitPrice: { type: "number", minimum: 0 },
    lineTotal: { type: "number", minimum: 0 },
  },
} as const;

const orderStatusValues = ["pending", "paid", "processing", "fulfilled", "cancelled", "refunded"] as const;
const paymentStatusValues = ["unpaid", "requires_action", "paid", "failed", "refunded"] as const;

const orderSchema = {
  type: "object",
  required: [
    "id",
    "customer",
    "currency",
    "subtotal",
    "shipping",
    "tax",
    "total",
    "taxRate",
    "taxIncluded",
    "status",
    "paymentStatus",
    "shippingAddress",
    "items",
    "createdAt",
    "updatedAt",
  ],
  properties: {
    id: { type: "string", format: "uuid" },
    customer: {
      type: "object",
      required: ["email", "name"],
      properties: {
        email: { type: "string", format: "email" },
        name: { type: "string" },
        phone: { type: "string" },
      },
    },
    currency: { type: "string", enum: currencyValues },
    subtotal: { type: "number", minimum: 0 },
    discount: { type: "number", minimum: 0 },
    promoCode: { type: "string" },
    shipping: { type: "number", minimum: 0 },
    tax: { type: "number", minimum: 0 },
    total: { type: "number", minimum: 0 },
    taxRate: { type: "number", minimum: 0, maximum: 1 },
    taxIncluded: { type: "boolean" },
    status: { type: "string", enum: orderStatusValues },
    paymentStatus: { type: "string", enum: paymentStatusValues },
    paymentProvider: { type: "string" },
    paymentReference: { type: "string" },
    shippingAddress: addressSchema,
    billingAddress: addressSchema,
    items: { type: "array", items: orderItemSchema },
    createdAt: { type: "string", format: "date-time" },
    updatedAt: { type: "string", format: "date-time" },
  },
} as const;

const adminProductSchema = {
  ...productSchema,
  properties: {
    ...productSchema.properties,
    previousSlugs: { type: "array", items: { type: "string" }, readOnly: true },
    sku: { type: "string", description: "Optional unique Studio stock code. Omit to preserve or send an empty string to clear." },
  },
} as const;

const adminProductBodySchema = {
  type: "object",
  required: [
    "id",
    "slug",
    "status",
    "name",
    "category",
    "collection",
    "price",
    "colors",
    "material",
    "occasion",
    "images",
    "description",
    "details",
  ],
  properties: {
    ...adminProductSchema.properties,
  },
} as const;

const adminCollectionBodySchema = {
  type: "object",
  required: ["id", "title", "description", "image", "cta"],
  properties: {
    ...collectionSchema.properties,
    sortOrder: { type: "integer", minimum: 0, default: 0 },
  },
} as const;

const adminCategoryBodySchema = {
  type: "object",
  required: ["name"],
  properties: {
    id: { type: "string", minLength: 1 },
    name: { type: "string", minLength: 1 },
    image: { type: "string", format: "uri" },
    sortOrder: { type: "integer", minimum: 0, default: 0 },
  },
} as const;

export const openApiSchemas = {
  error: errorSchema,
  product: productSchema,
  collection: collectionSchema,
  category: categorySchema,
  idParams: idParamsSchema,
  productListResponse: {
    type: "object",
    required: ["data", "meta"],
    properties: {
      data: { type: "array", items: productSchema },
      meta: productListMetaSchema,
    },
  },
  productResponse: {
    type: "object",
    required: ["data"],
    properties: {
      data: productSchema,
    },
  },
  collectionsResponse: {
    type: "object",
    required: ["data"],
    properties: {
      data: { type: "array", items: collectionSchema },
    },
  },
  collectionResponse: {
    type: "object",
    required: ["data"],
    properties: {
      data: collectionSchema,
    },
  },
  adminCategoriesResponse: {
    type: "object",
    required: ["data"],
    properties: {
      data: { type: "array", items: categorySchema },
    },
  },
  adminCategoryResponse: {
    type: "object",
    required: ["data"],
    properties: {
      data: categorySchema,
    },
  },
  marketSettingsResponse: {
    type: "object",
    required: ["data"],
    properties: {
      data: marketSettingsSchema,
    },
  },
  cartValidationBody: {
    type: "object",
    required: ["items"],
    properties: {
      country:{type:"string",maxLength:80},
      promoCode: { type: "string", minLength: 1, maxLength: 40 },
      currency: { type: "string", enum: currencyValues },
      items: {
        type: "array",
        maxItems: 50,
        items: {
          type: "object",
          required: ["productId", "quantity"],
          properties: {
            productId: { type: "string", minLength: 1 },
            quantity: { type: "integer", minimum: 1, maximum: 99 },
            color: { type: "string", minLength: 1 },
          },
        },
      },
    },
  },
  cartValidationResponse: {
    type: "object",
    required: ["data"],
    properties: {
      data: {
        type: "object",
        required: ["currency", "subtotal", "items", "canCheckout"],
        properties: {
          currency: { type: "string", enum: currencyValues },
          subtotal: { type: "number", minimum: 0 },
          items: { type: "array", items: validatedCartItemSchema },
          canCheckout: { type: "boolean" },
        },
      },
    },
  },
  createOrderBody: {
    type: "object",
    required: ["customer", "shippingAddress", "items"],
    properties: {
      promoCode: { type: "string", minLength: 1, maxLength: 40 },
      checkoutKey: { type: "string", format: "uuid" },
      expectedTotal: { type: "number", minimum: 0 },
      currency: { type: "string", enum: currencyValues },
      customer: {
        type: "object",
        required: ["email", "name"],
        properties: {
          email: { type: "string", format: "email" },
          name: { type: "string", minLength: 1 },
          phone: { type: "string", minLength: 1 },
        },
      },
      shippingAddress: addressSchema,
      billingAddress: addressSchema,
      items: {
        type: "array",
        minItems: 1,
        maxItems: 50,
        items: {
          type: "object",
          required: ["productId", "quantity"],
          properties: {
            productId: { type: "string", minLength: 1 },
            quantity: { type: "integer", minimum: 1, maximum: 99 },
            color: { type: "string", minLength: 1 },
          },
        },
      },
      notes: { type: "string", maxLength: 1000 },
      marketingOptIn: { type: "boolean" },
    },
  },
  order: orderSchema,
  checkoutSessionBody: {
    type: "object",
    required: ["email"],
    properties: {
      email: { type: "string", format: "email" },
    },
  },
  checkoutSessionResponse: {
    type: "object",
    required: ["data"],
    properties: {
      data: {
        type: "object",
        required: ["id", "url"],
        properties: {
          id: { type: "string" },
          url: { type: "string", format: "uri" },
        },
      },
    },
  },
  webhookAckResponse: {
    type: "object",
    required: ["received"],
    properties: {
      received: { type: "boolean" },
    },
  },
  orderResponse: {
    type: "object",
    required: ["data"],
    properties: {
      data: orderSchema,
    },
  },
  orderListResponse: {
    type: "object",
    required: ["data", "meta"],
    properties: {
      data: { type: "array", items: orderSchema },
      meta: {
        type: "object",
        required: ["total", "limit", "offset"],
        properties: {
          total: { type: "integer", minimum: 0 },
          limit: { type: "integer", minimum: 1 },
          offset: { type: "integer", minimum: 0 },
        },
      },
    },
  },
  adminProductBody: adminProductBodySchema,
  adminProductResponse: {
    type: "object", required: ["data"], properties: { data: adminProductSchema },
  },
  adminProductListResponse: {
    type: "object", required: ["data", "meta"],
    properties: { data: { type: "array", items: adminProductSchema }, meta: productListMetaSchema },
  },
  adminCollectionBody: adminCollectionBodySchema,
  adminCategoryBody: adminCategoryBodySchema,
  studioOrderResponse: {
    type: "object", properties: { data: {
      ...orderSchema, properties: { ...orderSchema.properties,
        carrier:{type:"string"},tracking:{type:"string"},notes: { type: "string" }, revision: { type: "integer" }, adminNotes: { type: "string" },
        refunded: { type: "number" }, refundState: { type: "string" }, stripeIntent: { type: "string" },
        evidence: { type: "object", properties: {
          webhooks: { type: "array", items: { type: "object", properties: {
            id: { type: "string" }, at: { type: "string", format: "date-time" },
            type: { type: "string", enum: ["checkout.session.completed", "checkout.session.async_payment_succeeded"] },
          } } },
          browserReturn: { type: "boolean" },
          confirmations: { type: "array", items: { type: "object", properties: {
            status: { type: "string", enum: ["sent", "failed", "skipped"] }, at: { type: "string", format: "date-time" },
            providerIdPresent: { type: "boolean" },
            outcome: { type: "string", nullable: true },
            occurredAt: { type: "string", format: "date-time", nullable: true },
          } } },
        } },
      },
    } },
  },
  adminOrderUpdateBody: {
    type: "object", required: ["revision"],
    properties: {
      revision: { type: "integer", minimum: 1 },
      status: { type: "string", enum: ["processing", "fulfilled"] },
      carrier:{type:"string"},tracking:{type:"string"},adminNotes: { type: "string", maxLength: 1000 },
    },
  },
  adminInventoryBody: {
    type: "object",
    required: ["quantity"],
    properties: {
      quantity: { type: "integer", minimum: 0 },
      stockVersion: { type: "string", minLength: 1, maxLength: 64 },
    },
  },
  adminArchiveResponse: {
    type: "object",
    required: ["data"],
    properties: {
      data: {
        type: "object",
        required: ["archived"],
        properties: {
          archived: { type: "boolean" },
        },
      },
    },
  },
} as const;
