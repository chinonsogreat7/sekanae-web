import { getPool } from "../db/pool.js";
import { getOrderItems, mapOrderFromRows } from "./order-repository.js";
import { recordAuditLog } from "./audit-repository.js";
import type { Order } from "../services/order-service.js";

type RefundState = "pending" | "failed" | "partial" | "succeeded";
export type StudioOrder = Order & {
  revision: number;
  adminNotes: string;
  stripeIntent?: string;
  refundState?: RefundState;
  refunded: number;
};

// These fields are never part of a storefront order or receipt.
export async function getStudioOrder(id: string): Promise<StudioOrder | undefined> {
  const {
    rows: [row],
  } = await getPool().query("select * from orders where id=$1", [id]);
  if (!row) return;
  return {
    ...mapOrderFromRows(row, (await getOrderItems([id])).get(id) ?? []),
    adminNotes: row.admin_notes ?? "",
    revision: row.revision,
    stripeIntent: row.stripe_intent ?? undefined,
    refunded: row.refunded_cents / 100,
    refundState: row.refund_state ?? undefined,
  };
}

type StudioPatch = { revision: number; status?: "processing" | "fulfilled"; adminNotes?: string };

export async function editStudioOrder(id: string, patch: StudioPatch, actorEmail?: string) {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const result = await client.query(
      `update orders set status=coalesce($3,status), admin_notes=coalesce($4,admin_notes), updated_at=now()
        where id=$1 and revision=$2 and ($3::text is null or (
          payment_status='paid' and refund_state is distinct from 'pending' and
          ((status='paid' and $3='processing') or (status='processing' and $3='fulfilled'))
        ))`,
      [id, patch.revision, patch.status, patch.adminNotes],
    );
    if (result.rowCount) {
      await recordAuditLog(
        {
          actorEmail,
          action: "update",
          entityType: "order",
          entityId: id,
          summary: patch.status ? "Moved order to " + patch.status : "Updated private order note",
          metadata: {
            revision: patch.revision,
            status: patch.status,
            noteChanged: patch.adminNotes !== undefined,
          },
        },
        client,
      );
    }
    await client.query("commit");
    return Boolean(result.rowCount);
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
}
