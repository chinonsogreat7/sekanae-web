import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { searchLimits } from "../../packages/catalog/src/product-search.js";
import { productImportRowsFromCsv, productCsvRowToProduct } from "../../src/admin/product-csv.js";

const databaseUrl = process.env.CSV_TEST_DATABASE_URL;
test("Studio SKU survives draft edits and archiving, and cannot be reused concurrently", { skip: !databaseUrl }, async () => {
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(databaseUrl!).hostname));
  process.env.NODE_ENV = "test";
  process.env.DATABASE_URL = databaseUrl;
  process.env.ADMIN_API_KEY = "csv-integration-local-key";
  const { buildServer } = await import("../src/server.js");
  const { getPool, closePool } = await import("../src/db/pool.js");
  const app = await buildServer();
  app.log.level = "silent";
  const headers = { authorization: "Bearer csv-integration-local-key" };
  const stamp = Date.now();
  const sku = `TEST-${stamp}`;
  const category = `Private-${stamp}`;
  const products = ["A","B"].map((letter) => productCsvRowToProduct(productImportRowsFromCsv(
    `name,category,price,stock,status,sku\n${letter} ${stamp},${category},14.99,2,draft,${sku}`,
  )[0]));
  const save = (payload: object, path = "") => app.inject({ method:"POST", url:"/api/admin/products"+path, headers, payload });
  const list = async (archived = false) => (await app.inject({url:`/api/admin/products?archived=${archived}`, headers})).json().data;
  const ids = products.map(p => p.id);
  try {
    const responses = await Promise.all(products.map((p,i) => save({...p,sku:i ? sku : " "+sku.toLowerCase()+" "},"/import")));
    assert.deepEqual(responses.map(r => r.statusCode).sort(), [200,409]);
    const winner = responses.findIndex(r => r.statusCode === 200);
    const saved = responses[winner].json().data;
    const other = products[1-winner];
    assert.equal(saved.sku, sku);
    assert.match(responses[1-winner].json().error.message,/SKU/);
    assert.equal((await list()).filter((p: {sku?:string}) => p.sku===sku).length,1);
    assert.equal((await getPool().query("select 1 from product_categories where name=$1",[category])).rowCount,0);
    assert.equal((await app.inject({url:"/api/products/"+saved.slug})).statusCode,404);
    assert.equal((await save({...saved,status:"published"})).statusCode,400);
    const edited = await save({...saved,sku:undefined,name:"Changed "+stamp});
    assert.equal(edited.statusCode,200,edited.body);
    assert.equal(edited.json().data.sku,sku);
    assert.deepEqual(edited.json().data.images,[]);
    assert.equal((await app.inject({method:"DELETE",url:"/api/admin/products/"+saved.id,headers})).statusCode,200);
    assert.ok((await list(true)).some((p:{sku?:string}) => p.sku===sku));
    assert.equal((await save(other,"/import")).statusCode,409);
    assert.equal((await save({},"/"+saved.id+"/restore")).statusCode,200);
    const changed = await save({...edited.json().data,sku:"new-"+stamp});
    assert.equal(changed.json().data.sku,"NEW-"+stamp);
    const next = await save(other,"/import");
    assert.equal(next.statusCode,200,next.body);
    assert.equal((await save({...next.json().data,sku:"new-"+stamp})).statusCode,409);
    const snapshot=changed.json().data;
    const photos=(version:string, code:string, images:string[])=>app.inject({
      method:"PATCH",url:"/api/admin/products/"+saved.id+"/draft-photos",headers,
      payload:{version,sku:code,images}
    });
    const cover="https://example.test/cover.jpg", side="https://example.test/side.jpg";
    assert.equal((await photos(snapshot.stockVersion,sku,[cover])).statusCode,409);
    const firstPhoto=await photos(snapshot.stockVersion,snapshot.sku,[cover]);
    assert.equal(firstPhoto.statusCode,200,firstPhoto.body);
    assert.equal((await photos(snapshot.stockVersion,snapshot.sku,[cover])).statusCode,409);
    const current=async()=> (await list()).find((p:{id:string})=>p.id===saved.id);
    assert.equal((await photos((await current()).stockVersion,snapshot.sku,[cover])).statusCode,409);
    assert.equal((await photos((await current()).stockVersion,snapshot.sku,[side,side])).statusCode,400);
    assert.equal((await photos((await current()).stockVersion,snapshot.sku,[side])).statusCode,200);
    const after=await current();
    assert.deepEqual(after.images,[cover,side]);
    assert.equal(after.status,"draft");
    assert.equal(after.stock,2);
    const batch = (payload: object[]) => app.inject({
      method:"PATCH", url:"/api/admin/products/draft-specs", headers, payload,
    });
    const specs = { id: after.id, sku: after.sku, version: after.stockVersion, dimensions:"18 cm", colors:["Gold"] };
    const anonymous = await app.inject({method:"PATCH",url:"/api/admin/products/draft-specs",payload:[specs]});
    assert.equal(anonymous.statusCode,401);
    assert.equal((await batch([specs, specs])).statusCode,400);
    assert.equal((await batch([{...specs,status:"published"}])).statusCode,400);
    assert.equal((await batch([{ ...specs, colors:["Gold","gold"] }])).statusCode,400);
    assert.equal((await batch([specs, {...specs,id:"zzz-absent",sku:"DOES-NOT-EXIST"}])).statusCode,409);
    assert.equal((await current()).details.dimensions,"");
    const result=await batch([specs]);
    assert.equal(result.statusCode,200,result.body);
    const updated=await current();
    assert.equal(updated.details.dimensions,"18 cm");
    assert.deepEqual(updated.colors,["Gold"]);
    assert.equal(updated.status,"draft");
    assert.equal(updated.stock,2);
    assert.deepEqual(updated.images,[cover,side]);
    assert.equal((await batch([{...specs,version:updated.stockVersion}])).statusCode,409);
    assert.equal((await batch([{id:specs.id,sku:specs.sku,version:after.stockVersion,material:"Steel"}])).statusCode,409);
    const partial = await save({
      ...updated, tags: ["Publication hold"], material: "Steel", colors: ["Gold"], occasion: ["Evening"],
      details: { materials: "", dimensions: "", care: "Keep dry", shipping: "Standard" },
    });
    assert.equal(partial.statusCode, 200, partial.body);
    const detailsOnly = { id: specs.id, sku: specs.sku, version: partial.json().data.stockVersion,
      materialDetails: "Stainless steel" };
    const concurrent = await Promise.all([batch([detailsOnly]), batch([detailsOnly])]);
    assert.deepEqual(concurrent.map(response => response.statusCode).sort(), [200, 409]);
    const filled = await current();
    assert.equal(filled.material, "Steel");
    assert.equal(filled.details.materials, "Stainless steel");
    assert.deepEqual(filled.tags, ["Publication hold"]);
    assert.equal(filled.stock, 2);
    assert.equal(filled.status, "draft");
    assert.equal((await batch([{...detailsOnly,version:filled.stockVersion,materialDetails:"Copper"}])).statusCode,409);
    const held = await save(filled);
    assert.equal(held.statusCode, 200, held.body);
    const blocked = await save({ ...held.json().data, status: "published" });
    assert.equal(blocked.statusCode, 400, blocked.body);
    assert.deepEqual((await current()).tags, ["Publication hold"]);
    assert.equal((await current()).stock, 2);
    assert.equal((await app.inject({url:"/api/products/"+after.slug})).statusCode,404);
    const eligible = { ...held.json().data, tags: [], status: "published" };
    for (const missing of [{ material: "" }, { images: [] }, { colors: [] },
      { details: { ...eligible.details, materials: "" } }, { details: { ...eligible.details, care: "" } }]) {
      assert.equal((await save({ ...eligible, ...missing })).statusCode, 400);
    }
    assert.equal((await current()).status, "draft");
    const published = await save(eligible);
    assert.equal(published.statusCode, 200, published.body);
    const live = (await app.inject({url:"/api/products/"+after.slug})).json().data;
    assert.equal(live.id, after.id);
    assert.equal(live.details.dimensions, "");
    assert.equal(live.stock, after.stock);
    assert.equal(live.price, after.price);
    assert.deepEqual(live.images, after.images);
    const measured = await save({ ...published.json().data, details: { ...eligible.details, dimensions: "18 cm" } });
    assert.equal(measured.statusCode, 200, measured.body);
    assert.equal((await current()).details.dimensions, "18 cm");
    const cleared = await save({...measured.json().data,sku:""});
    assert.equal(cleared.statusCode,200,cleared.body);
    assert.equal(cleared.json().data.sku,undefined);
    assert.equal((await getPool().query("select sku from products where id=$1",[other.id])).rows[0].sku,sku);
  } finally {
    await getPool().query("delete from audit_logs where entity_id=any($1)", [ids]);
    await getPool().query("delete from products where id=any($1)", [ids]);
    await app.close();
    await closePool();
  }
});

test("reviewed CSV imports persist minimal fields and reject duplicates without changing stock", { skip: !databaseUrl }, async () => {
  const target = new URL(databaseUrl!);
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname), "CSV integration tests require a local database");
  process.env.NODE_ENV = "test";
  process.env.DATABASE_URL = databaseUrl;
  process.env.ADMIN_API_KEY = "csv-integration-local-key";
  const { buildServer } = await import("../src/server.js");
  const { getPool, closePool } = await import("../src/db/pool.js");
  const app = await buildServer();
  app.log.level = "silent";
  const name = `CSV Integration ${Date.now()}`;
  const product = productCsvRowToProduct(productImportRowsFromCsv(`name,category,price,stock,status\n${name},Handbags,12.50,3,draft`)[0]);
  const headers = { authorization: "Bearer csv-integration-local-key" };
  try {
    const unauthorized = await app.inject({ method: "POST", url: "/api/admin/products/import", payload: product });
    assert.equal(unauthorized.statusCode, 401);
    const invalid = await app.inject({ method: "POST", url: "/api/admin/products/import", headers, payload: { ...product, stock: -1 } });
    assert.equal(invalid.statusCode, 400);
    const premature = await app.inject({method:"POST",url:"/api/admin/products/import",headers,payload:{...product,status:"published"}});
    assert.equal(premature.statusCode,400);
    const missingStatus = { ...product };
    delete missingStatus.status;
    assert.equal((await app.inject({ method: "POST", url: "/api/admin/products/import", headers, payload: missingStatus })).statusCode, 400);
    const response = await app.inject({ method: "POST", url: "/api/admin/products/import", headers, payload: product });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().data.stock, 3);
    assert.deepEqual(response.json().data.images, []);
    const duplicate = await app.inject({ method: "POST", url: "/api/admin/products/import", headers, payload: { ...product, stock: 99 } });
    assert.equal(duplicate.statusCode, 409, duplicate.body);
    const conflictingSlug = await app.inject({ method: "POST", url: "/api/admin/products/import", headers, payload: { ...product, id: `${product.id}-different` } });
    assert.equal(conflictingSlug.statusCode, 409, conflictingSlug.body);
    const saved = await getPool().query("select quantity from inventory where product_id=$1", [product.id]);
    assert.equal(saved.rows[0].quantity, 3);
    const catalog = await app.inject({ method: "GET", url: "/api/admin/products", headers });
    assert.equal(catalog.statusCode, 200);
    assert.ok(catalog.json().data.some((item: { id: string }) => item.id === product.id));
    const audit = await getPool().query("select action from audit_logs where entity_id=$1", [product.id]);
    assert.equal(audit.rows[0].action, "csv_import");
  } finally {
    await getPool().query("delete from audit_logs where entity_id=$1", [product.id]);
    await getPool().query("delete from products where id=$1", [product.id]);
    await app.close();
    await closePool();
  }
});

test("Product search fields and public URL history survive edits without exposing drafts", { skip: !databaseUrl }, async () => {
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(databaseUrl!).hostname));
  process.env.NODE_ENV = "test";
  process.env.DATABASE_URL = databaseUrl;
  process.env.ADMIN_API_KEY = "csv-integration-local-key";
  const { buildServer } = await import("../src/server.js");
  const { getPool, closePool } = await import("../src/db/pool.js");
  const { products } = await import("../../packages/catalog/src/index.js");
  const app = await buildServer();
  app.log.level = "silent";
  const headers = { authorization: "Bearer csv-integration-local-key" };
  const stamp = Date.now();
  const first = ("first-" + stamp).padEnd(searchLimits.slug, "a");
  const id = "p-" + first;
  const otherId = "p-other-" + stamp;
  const second = "second-" + stamp;
  const images = ["https://example.test/w_400,h_500/cover.jpg", "https://example.test/side.jpg"];
  const draft = {
    ...products[0], id, sku: "SEARCH-" + stamp, slug: "private-" + stamp, status: "draft", images,
    seoTitle: "A title & brand", metaDescription: "A custom summary.",
    imageAlt: { [images[0]]: products[0].name, [images[1]]: "Side view" },
  };
  const save = (payload: object) => app.inject({ method: "POST", url: "/api/admin/products", headers, payload });
  const edit = async (payload: object) => {
    const response = await save(payload);
    assert.equal(response.statusCode, 200, response.body);
    return response.json().data;
  };
  const read = (slug: string) => app.inject({ url: "/api/products/" + slug });
  try {
    for (const patch of [
      { slug: "invalid/slug" }, { slug: "a--b" }, { slug: first + "x" }, { seoTitle: "x".repeat(101) },
      { metaDescription: "x".repeat(321) }, { imageAlt: { [images[0]]: "x".repeat(251) } },
      { imageAlt: { "https://example.test/missing.jpg": "Unrelated" } }, { images: [images[0], images[0]] },
    ]) {
      assert.equal((await save({ ...draft, ...patch })).statusCode, 400);
    }
    const saved = await edit(draft);
    assert.deepEqual(saved.imageAlt, draft.imageAlt);
    assert.equal((await save({ ...saved, status: undefined, seoTitle: "Updated" })).statusCode, 400);
    assert.equal((await read(draft.slug)).statusCode, 404);
    // Render reruns the migration on startup. Explicit alt text must survive.
    await getPool().query(await readFile("database/migrations/032_product_search.sql", "utf8"));
    const moved = await edit({
      ...saved, name: "Renamed item", slug: first, images: [...images].reverse(),
      seoTitle: undefined, metaDescription: undefined, imageAlt: undefined,
    });
    assert.equal(moved.seoTitle, draft.seoTitle);
    assert.deepEqual(moved.imageAlt, draft.imageAlt);
    assert.equal(moved.metaDescription, draft.metaDescription);
    const visible = await edit({ ...moved, status: "published" });
    assert.equal((await read(first)).statusCode, 200);
    assert.equal((await read(draft.slug)).statusCode, 404);
    const stale = await save({ ...moved, slug: "stale-" + stamp, status: "published" });
    assert.equal(stale.statusCode, 409);
    assert.equal((await read("stale-" + stamp)).statusCode, 404);
    const renamed = await edit({ ...visible, slug: second });
    assert.deepEqual(renamed.previousSlugs, [first]);
    const resolved = (await read(first)).json().data;
    assert.equal(resolved.slug, second);
    assert.equal(resolved.seoTitle, draft.seoTitle);
    assert.equal(resolved.metaDescription, draft.metaDescription);
    assert.deepEqual(resolved.imageAlt, draft.imageAlt);
    assert.equal(resolved.images[0], images[1]);
    assert.equal(resolved.previousSlugs, undefined);
    assert.equal(resolved.sku, undefined);
    assert.equal((await app.inject({ method: "DELETE", url: "/api/admin/products/" + id, headers })).statusCode, 200);
    assert.equal((await read(first)).statusCode, 404);
    assert.equal((await read(second)).statusCode, 404);
    for (const slug of [first, second]) {
      const conflict = await save({ ...draft, id: otherId, slug, sku: undefined });
      assert.equal(conflict.statusCode, 409, conflict.body);
      assert.match(conflict.json().error.message, /URL/);
    }
    assert.equal((await app.inject({ method: "POST", url: "/api/admin/products/" + id + "/restore", headers })).statusCode, 200);
    assert.equal((await read(first)).json().data.slug, second);
    const restored = await edit({ ...renamed, slug: first, seoTitle: "", metaDescription: "", imageAlt: {} });
    assert.deepEqual(restored.previousSlugs, [second]);
    const cleared = (await read(second)).json().data;
    assert.equal(cleared.slug, first);
    assert.ok(!cleared.seoTitle && !cleared.metaDescription);
    assert.deepEqual(cleared.imageAlt ?? {}, {});
    await edit({ ...restored, status: "draft" });
    assert.equal((await read(first)).statusCode, 404);
    assert.equal((await read(second)).statusCode, 404);
  } finally {
    await getPool().query("delete from audit_logs where entity_id=any($1)", [[id, otherId]]);
    await getPool().query("delete from products where id=any($1)", [[id, otherId]]);
    await app.close();
    await closePool();
  }
});
