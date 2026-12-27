import {queueNotice} from "../services/notices.js";
import { getPool } from "../db/pool.js";
import { getOrderItems, mapOrderFromRows } from "./order-repository.js";
import { recordAuditLog } from "./audit-repository.js";
import type { Order } from "../services/order-service.js";

type RefundState = "pending" | "failed" | "partial" | "succeeded";
export type StudioOrder = Order & {
  carrier?:string; tracking?:string;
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
    carrier:row.carrier??undefined,tracking:row.tracking??undefined,
    adminNotes: row.admin_notes ?? "",
    revision: row.revision,
    stripeIntent: row.stripe_intent ?? undefined,
    refunded: row.refunded_cents / 100,
    refundState: row.refund_state ?? undefined,
  };
}

type StudioPatch = { carrier?:string;tracking?:string; revision: number; status?: "processing" | "fulfilled"; adminNotes?: string };

export async function editStudioOrder(id: string, patch: StudioPatch, actorEmail?: string) {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const result = await client.query(
      `update orders set carrier=coalesce($5,carrier),tracking=coalesce($6,tracking), status=coalesce($3,status), admin_notes=coalesce($4,admin_notes), updated_at=now()
        where id=$1 and revision=$2 and ($3::text is null or (
          payment_status='paid' and refund_state is distinct from 'pending' and
          ((status='paid' and $3='processing') or (status='processing' and $3='fulfilled'))
        )) returning customer_email`,
      [id, patch.revision, patch.status, patch.adminNotes,patch.carrier,patch.tracking],
    );
    if (result.rowCount) {
      if(patch.status==="fulfilled"){
        await queueNotice("shipment:"+id,result.rows[0].customer_email,"Your SEKANAE order is on its way","Order #"+id.slice(0,8)+" has shipped."+(patch.carrier?" Track with "+patch.carrier+" using "+patch.tracking+".":""),client);
      }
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
