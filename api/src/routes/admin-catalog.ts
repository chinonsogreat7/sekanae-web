import { draftUpdates } from "../../../packages/admin/src/draft-specs.js";
import { studioTransaction } from "../auth/studio-login.js";
import type { FastifyInstance } from "fastify";
import { getAdminActorEmail, requireAdmin } from "../auth/admin.js";
import { ok } from "../http.js";
import { recordAuditLog } from "../repositories/audit-repository.js";
import { openApiSchemas } from "../openapi/schemas.js";
import { z } from "zod";
import { listCollectionsFromDatabase } from "../repositories/catalog-repository.js";
import {
  categoryBodySchema,
  collectionBodySchema,
  idParamSchema,
  inventoryBodySchema,
  productSaveSchema,
  productImportBodySchema,
} from "./admin-catalog-schemas.js";
import {
  listAdminProducts,
  restoreProductInDatabase,
  restoreCollectionInDatabase,
  listCategoriesInDatabase,
  softDeleteCategoryInDatabase,
  softDeleteCollectionInDatabase,
  softDeleteProductInDatabase,
  updateInventoryInDatabase,
  upsertCategoryInDatabase,
  upsertCollectionInDatabase,
  upsertProductInDatabase,
} from "../repositories/admin-catalog-repository.js";

const archiveQuery = { type: "object", properties: { archived: { type: "string", enum: ["true", "false"] } } } as const;
const parseArchiveQuery = (query: unknown) => z.object({ archived: z.enum(["true", "false"]).default("false") }).parse(query).archived === "true";

export async function registerAdminCatalogRoutes(app: FastifyInstance) {
  app.addHook("preValidation", requireAdmin);

  app.get("/admin/products", {
    schema: {
      tags: ["Admin"],
      summary: "List admin products",
      description: "Returns active admin products, including drafts. Use archived=true for archived products.",
      querystring: archiveQuery,
      security: [{ bearerAuth: [] }],
      response: {
        200: openApiSchemas.adminProductListResponse,
        400: openApiSchemas.error,
        401: openApiSchemas.error,
        503: openApiSchemas.error,
      },
    },
  }, async (request) => {
    const products = await listAdminProducts(parseArchiveQuery(request.query));

    return ok(products, {
      total: products.length,
      limit: products.length,
      offset: 0,
      categories: [...new Set(products.map((product) => product.category))].sort(),
      colors: [...new Set(products.flatMap((product) => product.colors))].sort(),
      materials: [...new Set(products.map((product) => product.material))].sort(),
      occasions: [...new Set(products.flatMap((product) => product.occasion))].sort(),
      tags: [...new Set(products.flatMap((product) => product.tags ?? []))].sort(),
    });
  });

  app.get("/admin/collections", {
    schema: {
      tags: ["Admin"], summary: "List active or archived collections",
      security: [{ bearerAuth: [] }], querystring: archiveQuery,
      response: { 200: openApiSchemas.collectionsResponse, 400: openApiSchemas.error, 401: openApiSchemas.error },
    },
  }, async (request) => ok(await listCollectionsFromDatabase(parseArchiveQuery(request.query))));

  for (const entity of ["product", "collection"] as const) {
    app.post(`/admin/${entity}s/:id/restore`, {
      schema: {
        tags: ["Admin"], summary: `Unarchive ${entity}`,
        description: "Restores the record without changing its data or publication status.",
        security: [{ bearerAuth: [] }], params: openApiSchemas.idParams,
        response: {
          200: { type: "object", required: ["data"], properties: { data: { type: "object", required: ["restored"], properties: { restored: { type: "boolean" } } } } },
          401: openApiSchemas.error, 404: openApiSchemas.error, 503: openApiSchemas.error,
        },
      },
    }, async (request, reply) => {
      const { id } = idParamSchema.parse(request.params);
      const restored = await (entity === "product" ? restoreProductInDatabase(id) : restoreCollectionInDatabase(id));
      if (!restored) return reply.status(404).send({ error: { code: "ARCHIVED_ITEM_NOT_FOUND", message: `Archived ${entity} not found. It may already have been restored.` } });
      await recordAuditLog({ actorEmail: getAdminActorEmail(request), action: "restore", entityType: entity, entityId: id, summary: `Unarchived ${entity} ${id}` });
      return ok({ restored: true });
    });
  }

  app.post("/admin/products", {
    schema: {
      tags: ["Admin"],
      summary: "Create or update product",
      description: "Saves a product and its search and sharing settings. A changed public URL stays reserved for this product. Omit SEO fields to preserve overrides or send empty values to restore defaults.",
      security: [{ bearerAuth: [] }],
      body: openApiSchemas.adminProductBody,
      response: {
        200: openApiSchemas.adminProductResponse,
        400: openApiSchemas.error,
        409: openApiSchemas.error,
        401: openApiSchemas.error,
        503: openApiSchemas.error,
      },
    },
  }, async (request) => {
    const product = productSaveSchema.parse(request.body);
    const savedProduct = await upsertProductInDatabase(product);

    await recordAuditLog({
      actorEmail: getAdminActorEmail(request),
      action: "upsert",
      entityType: "product",
      entityId: savedProduct.id,
      summary: `Saved product ${savedProduct.name}`,
      metadata: { slug: savedProduct.slug, sku: savedProduct.sku, stock: savedProduct.stock },
    });

    return ok(savedProduct);
  });

  app.post("/admin/products/import", {
    schema: {
      tags: ["Admin"],
      summary: "Import one reviewed CSV product",
      description: "Creates a product after CSV review. Only drafts may omit photos and merchandising details. Existing products are never overwritten.",
      security: [{ bearerAuth: [] }],
      body: {
        ...openApiSchemas.adminProductBody,
        required: [...openApiSchemas.adminProductBody.required, "stock"],
      },
      response: {
        200: openApiSchemas.adminProductResponse,
        400: openApiSchemas.error,
        401: openApiSchemas.error,
        409: openApiSchemas.error,
        503: openApiSchemas.error,
      },
    },
  }, async (request) => {
    const product = productImportBodySchema.parse(request.body);
    const savedProduct = await upsertProductInDatabase(product, { createOnly: true });
    await recordAuditLog({
      actorEmail: getAdminActorEmail(request),
      action: "csv_import",
      entityType: "product",
      entityId: savedProduct.id,
      summary: `Imported product ${savedProduct.name} from reviewed CSV`,
      metadata: { slug: savedProduct.slug, sku: savedProduct.sku, stock: savedProduct.stock, status: savedProduct.status },
    });
    return ok(savedProduct);
  });

  app.patch("/admin/products/draft-specs", { bodyLimit: 128 * 1024 }, async request => {
    const updates = draftUpdates.parse(request.body);
    const actorEmail = getAdminActorEmail(request);
    // Lock in a consistent order. A stale row rolls back all edits and audit entries.
    await studioTransaction(async client => {
      for (const { id, sku, version, material, materialDetails, dimensions, colors } of updates.sort((a, b) => a.id < b.id ? -1 : 1)) {
        const conflict = () => Object.assign(new Error("Review " + sku + " again. The draft or its details changed. No updates saved."), { statusCode: 409 });
        const draft = await client.query(`
          select trim(details_materials)='' as missing_details from products
          where id=$1 and sku=$2 and active and status='draft'
          and ($3::text is null or trim(material)='')
          and ($4::text is null or trim(details_dimensions)='')
          and ($5::text is null or trim(details_materials)='')
          for update`, [id, sku, material, dimensions, materialDetails]);
        if (!draft.rowCount) throw conflict();
        const stock = await client.query(
          "update inventory set updated_at=clock_timestamp() where product_id=$1 and updated_at::text=$2 returning variants", [id, version],
        );
        if (!stock.rowCount) throw conflict();
        if (colors) {
          if (stock.rows[0].variants || (await client.query("select 1 from product_colors where product_id=$1", [id])).rowCount)
            throw conflict();
          await client.query(`insert into product_colors(product_id,color,sort_order)
            select $1, value, ordinal-1 from unnest($2::text[]) with ordinality as c(value,ordinal)`, [id, colors]);
        }
        await client.query(`update products set material=coalesce($2,material),
          details_materials=case when trim(details_materials)='' then coalesce($4,$2,details_materials) else details_materials end,
          details_dimensions=coalesce($3,details_dimensions), updated_at=now() where id=$1`, [id, material, dimensions, materialDetails]);
        await recordAuditLog({ actorEmail, action: "update", entityType: "product", entityId: id,
          summary: "Filled confirmed draft details for " + sku,
          metadata: { fields: [
            material && "material",
            (materialDetails || (material && draft.rows[0].missing_details)) && "materialDetails",
            dimensions && "dimensions", colors && "colors",
          ].filter(Boolean) },
        }, client);
      }
    });
    return ok({ updated: updates.length });
  });

  app.patch("/admin/products/:id/draft-photos", {
    schema: {
      tags: ["Admin"], summary: "Append reviewed photos to a matching draft",
      security: [{bearerAuth:[]}], params: openApiSchemas.idParams,
      body: {
        type: "object", required: ["sku","version","images"],
        properties: {
          sku: {type:"string",minLength:1,maxLength:64},
          version:{type:"string",minLength:1,maxLength:64},
          images:{type:"array",minItems:1,maxItems:50,items:{type:"string",format:"uri"}},
        },
      },
    },
  }, async (request, reply) => {
    const {id} = idParamSchema.parse(request.params);
    const {sku, version, images} = z.object({
      sku: z.string().min(1), version: z.string().min(1),
      images: z.array(z.url({protocol:/^https$/})).min(1).max(50)
        .refine(urls => new Set(urls).size === urls.length, "Each photo can only appear once."),
    }).parse(request.body);
    const saved = await studioTransaction(async client => {
      // Same locking order as an editor save. Do not replace a full product for a photo change.
      const draft = await client.query(
        "select id from products where id=$1 and sku=$2 and active and status='draft' for update", [id,sku],
      );
      if (!draft.rowCount) return false;
      const existing = await client.query(
        "select 1 from product_images where product_id=$1 and url=any($2::text[]) limit 1", [id, images],
      );
      if (existing.rowCount) return false;
      const changed = await client.query(
        "update inventory set updated_at=clock_timestamp() where product_id=$1 and updated_at::text=$2", [id,version],
      );
      if (!changed.rowCount) return false;
      await client.query(`
        insert into product_images(product_id,url,alt,sort_order)
        select $1,u.url,'',coalesce((select max(sort_order) from product_images where product_id=$1),-1)+u.position
        from unnest($2::text[]) with ordinality u(url,position)`, [id,images]);
      await client.query("update products set updated_at=now() where id=$1",[id]);
      await recordAuditLog({
        actorEmail:getAdminActorEmail(request),action:"update",entityType:"product",entityId:id,
        summary:"Added " + images.length + " photos to draft " + sku,
      },client);
      return true;
    });
    if (!saved) return reply.code(409).send({error:{message:"Draft changed. Review the current SKU and photos before retrying."}});
    return ok({saved});
  });

  app.patch("/admin/products/:id/inventory", {
    schema: {
      tags: ["Admin"],
      summary: "Update product inventory",
      security: [{ bearerAuth: [] }],
      params: openApiSchemas.idParams,
      body: openApiSchemas.adminInventoryBody,
      response: {
        200: openApiSchemas.adminProductResponse,
        400: openApiSchemas.error,
        401: openApiSchemas.error,
        404: openApiSchemas.error,
        409: openApiSchemas.error,
        503: openApiSchemas.error,
      },
    },
  }, async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const { quantity, stockVersion } = inventoryBodySchema.parse(request.body);
    const product = await updateInventoryInDatabase(id, quantity, stockVersion);

    if (!product) {
      return reply.status(404).send({
        error: {
          code: "PRODUCT_NOT_FOUND",
          message: "Product not found.",
        },
      });
    }

    await recordAuditLog({
      actorEmail: getAdminActorEmail(request),
      action: "update_inventory",
      entityType: "product",
      entityId: id,
      summary: `Updated inventory for ${product.name} to ${product.stock}`,
      metadata: { quantity: product.stock },
    });

    return ok(product);
  });

  app.delete("/admin/products/:id", {
    schema: {
      tags: ["Admin"],
      summary: "Archive product",
      description: "Soft-deletes a product by marking it inactive.",
      security: [{ bearerAuth: [] }],
      params: openApiSchemas.idParams,
      response: {
        200: openApiSchemas.adminArchiveResponse,
        401: openApiSchemas.error,
        404: openApiSchemas.error,
        503: openApiSchemas.error,
      },
    },
  }, async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const archived = await softDeleteProductInDatabase(id);

    if (!archived) {
      return reply.status(404).send({
        error: {
          code: "PRODUCT_NOT_FOUND",
          message: "Product not found.",
        },
      });
    }

    await recordAuditLog({
      actorEmail: getAdminActorEmail(request),
      action: "archive",
      entityType: "product",
      entityId: id,
      summary: `Archived product ${id}`,
    });

    return ok({ archived: true });
  });

  app.post("/admin/collections", {
    schema: {
      tags: ["Admin"],
      summary: "Create or update collection",
      security: [{ bearerAuth: [] }],
      body: openApiSchemas.adminCollectionBody,
      response: {
        200: openApiSchemas.collectionResponse,
        409: openApiSchemas.error,
        400: openApiSchemas.error,
        401: openApiSchemas.error,
        503: openApiSchemas.error,
      },
    },
  }, async (request) => {
    const collection = collectionBodySchema.parse(request.body);
    const savedCollection = await upsertCollectionInDatabase(collection);

    await recordAuditLog({
      actorEmail: getAdminActorEmail(request),
      action: "upsert",
      entityType: "collection",
      entityId: savedCollection.id,
      summary: `Saved collection ${savedCollection.title}`,
    });

    return ok(savedCollection);
  });

  app.get("/admin/categories", {
    schema: {
      tags: ["Admin"],
      summary: "List product categories",
      security: [{ bearerAuth: [] }],
      response: {
        200: openApiSchemas.adminCategoriesResponse,
        401: openApiSchemas.error,
        503: openApiSchemas.error,
      },
    },
  }, async () => ok(await listCategoriesInDatabase()));

  app.post("/admin/categories", {
    schema: {
      tags: ["Admin"],
      summary: "Create or update product category",
      security: [{ bearerAuth: [] }],
      body: openApiSchemas.adminCategoryBody,
      response: {
        200: openApiSchemas.adminCategoryResponse,
        400: openApiSchemas.error,
        401: openApiSchemas.error,
        503: openApiSchemas.error,
      },
    },
  }, async (request) => {
    const category = categoryBodySchema.parse(request.body);
    const savedCategory = await upsertCategoryInDatabase(category);

    await recordAuditLog({
      actorEmail: getAdminActorEmail(request),
      action: "upsert",
      entityType: "category",
      entityId: savedCategory.id,
      summary: `Saved category ${savedCategory.name}`,
    });

    return ok(savedCategory);
  });

  app.delete("/admin/categories/:id", {
    schema: {
      tags: ["Admin"],
      summary: "Archive product category",
      security: [{ bearerAuth: [] }],
      params: openApiSchemas.idParams,
      response: {
        200: openApiSchemas.adminArchiveResponse,
        401: openApiSchemas.error,
        404: openApiSchemas.error,
        503: openApiSchemas.error,
      },
    },
  }, async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const archived = await softDeleteCategoryInDatabase(id);

    if (!archived) {
      return reply.status(404).send({
        error: {
          code: "CATEGORY_NOT_FOUND",
          message: "Category not found.",
        },
      });
    }

    await recordAuditLog({
      actorEmail: getAdminActorEmail(request),
      action: "archive",
      entityType: "category",
      entityId: id,
      summary: `Archived category ${id}`,
    });

    return ok({ archived: true });
  });

  app.delete("/admin/collections/:id", {
    schema: {
      tags: ["Admin"],
      summary: "Archive collection",
      description: "Soft-deletes a collection by marking it inactive.",
      security: [{ bearerAuth: [] }],
      params: openApiSchemas.idParams,
      response: {
        200: openApiSchemas.adminArchiveResponse,
        401: openApiSchemas.error,
        404: openApiSchemas.error,
        503: openApiSchemas.error,
      },
    },
  }, async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const archived = await softDeleteCollectionInDatabase(id);

    if (!archived) {
      return reply.status(404).send({
        error: {
          code: "COLLECTION_NOT_FOUND",
          message: "Collection not found.",
        },
      });
    }

    await recordAuditLog({
      actorEmail: getAdminActorEmail(request),
      action: "archive",
      entityType: "collection",
      entityId: id,
      summary: `Archived collection ${id}`,
    });

    return ok({ archived: true });
  });
}
