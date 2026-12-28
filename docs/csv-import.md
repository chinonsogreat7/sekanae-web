# Product CSV imports

Open **Admin → Products → Bulk add products**, download the template, and fill **A/name, B/category, D/price, N/stock and T/status**. Prices use EUR and status must be `draft` or `published`. Retain the header names for every column you use. Add a unique SKU in column U to match photos later. Search by name as well as SKU before importing to avoid counting an existing unassigned draft twice.

Drafts can wait for photos and product information. To publish, supply a positive price, photos, colours, material, occasions, description, material details, dimensions, care and shipping. Zero stock displays as sold out. Use the **Publication hold** tag for a draft awaiting approval. The **Drafts · on hold** filter finds these records. Publishing is blocked until someone reviews the piece and removes the tag.

Select the CSV to open the editable review. This does not save products or upload images. Fix any row errors, edit the five required fields or open **Optional details**, and remove unwanted rows. If referencing images, separate exact local file names with `|`, then select the matching image files.

Review the defaults and publishing counts, check the review checkbox, and press **Confirm import**. All remaining rows must be valid. Published rows become visible immediately; draft rows stay in the admin. Existing products cannot be overwritten by this importer. Successful rows are locked; failures stay editable for retry.

Use **Save review for later** to keep edits without importing products. Under **Saved CSV reviews**, press **Resume** to restore rows, edits and import results after navigating away, reloading, or signing in again. Saved reviews belong to the signed-in admin. Local image files must be reselected; their names are preserved in the review.

Final import saves the reviewed values first, then records each row result with a small incremental update. Successful rows remain locked when resumed. If progress cannot be saved, the import pauses; keep the page open and save a new copy to retain the latest result. Stale changes from another tab are rejected rather than overwriting a newer saved review. Review persistence does not itself create products or upload images.

Removing a saved review does not remove products already imported. Unsaved changes can still be lost when leaving or reloading, so save before leaving. Import records are logged individually in Audit. Image uploads require the normal Cloudinary configuration.

Database migration `017_admin_saved_work.sql` is required for saved reviews and saved order views.

## Add photos after importing

Open **Products → Add photos to drafts by SKU**. Name the first file `SK-NEC-001.jpg`, the next `SK-NEC-001__2.jpg` and so on. Each draft accepts up to 50 files per batch, up to 8 MB each, in JPEG, PNG, WebP or AVIF format. Fix unmatched or ambiguous files and duplicate numbers before confirming the preview. Photos append in numeric order. The existing cover stays first. If the draft changed, reload and check the current photos before retrying.

Validation:

```sh
node --import tsx --test api/tests/product-csv.test.ts
CSV_TEST_DATABASE_URL=postgresql://USER@127.0.0.1:5432/LOCAL_DATABASE node --import tsx --test api/tests/product-csv.integration.test.ts
```

The integration test requires a migrated local database. It creates a uniquely named product, verifies import/duplicate protection, and removes its own data afterward.
