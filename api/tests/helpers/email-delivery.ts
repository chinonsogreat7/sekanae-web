import { randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { Webhook } from "svix";

export async function verifyEmailDelivery(app: FastifyInstance, pool: Pool, order: string, auth: { authorization: string }) {
  const { config } = await import("../../src/config.js");
  const url = "/api/resend/webhook";
  const message = randomUUID();
  const secret = "whsec_" + randomBytes(32).toString("base64");
  const signer = new Webhook(secret);
  const data = { email_id: message, to: ["sample@example.test"], subject: "private subject" };
  const event = (type: string, time = 0) => JSON.stringify({
    type: "email." + type, created_at: new Date(Date.now() + time).toISOString(), data,
  }, null, 2);
  const send = (payload: string, id = randomUUID(), stamp = new Date(), signed = payload) =>
    app.inject({ method: "POST", url, payload, headers: {
      "content-type": "application/json", "svix-id": id, "svix-timestamp": String(Math.floor(stamp.getTime()/1000)),
      "svix-signature": signer.sign(id, stamp, signed),
    } });
  const delivered = event("delivered");
  config.RESEND_WEBHOOK_SECRET = undefined;
  assert.equal((await send(delivered)).statusCode, 503);
  config.RESEND_WEBHOOK_SECRET = secret;
  assert.equal((await app.inject({ method:"POST", url, payload: {} })).statusCode, 400);
  assert.equal((await send(delivered + " ", randomUUID(), new Date(), delivered)).statusCode, 400);
  assert.equal((await send(delivered, randomUUID(), new Date(Date.now()-600_000))).statusCode, 400);
  assert.equal((await send("invalid JSON")).statusCode, 400);
  assert.equal((await send(event("opened"))).statusCode, 200);
  assert.equal((await send(JSON.stringify({type:"email.bounced"}))).statusCode, 400);
  assert.equal((await pool.query("select * from resend_delivery_events")).rowCount, 0);
  const id = randomUUID();
  const twice = await Promise.all([send(delivered,id),send(delivered,id)]);
  assert.deepEqual(twice.map(r => r.statusCode), [200,200]);
  const stored = (await pool.query("select * from resend_delivery_events")).rows;
  assert.equal(stored.length, 1);
  assert.doesNotMatch(JSON.stringify(stored), /private subject|sample@example/);
  await pool.query(`insert into email_events(id,order_id,recipient,template,subject,provider_message_id,status)
    values ($1,$2,'sample@example.test','customer_payment_confirmed','private subject',$3,'sent')`,
    [randomUUID(),order,message]);
  const get = async (path: string) => (await app.inject({url:"/api/admin/"+path,headers:auth})).json().data;
  const evidence = async () => (await get("orders/"+order)).evidence.confirmations[0];
  assert.equal((await evidence()).outcome, "delivered");
  assert.ok((await evidence()).occurredAt);
  await send(event("delivery_delayed", 1000));
  assert.equal((await evidence()).outcome, "delivered");
  data.email_id = randomUUID();
  await send(event("bounced",2000));
  assert.equal((await evidence()).outcome, "delivered");
  data.email_id = message;
  for (const [i,outcome] of ["bounced","failed","suppressed","complained"].entries()) {
    assert.equal((await send(event(outcome,3000+i))).statusCode, 200);
    assert.equal((await evidence()).outcome, outcome);
  }
  assert.equal((await app.inject({url:"/api/admin/email-delivery"})).statusCode,401);
  const report = await get("email-delivery");
  assert.equal(report.counts.problems, 1);
  assert.equal(report.counts.delivered, 0);
  assert.equal(report.recent.length, 1);
  assert.equal(report.testEnabled, false);
  assert.ok(report.lastEvent);
  assert.doesNotMatch(JSON.stringify(report), /private subject|sample@example/);
  assert.ok(!JSON.stringify(report).includes(message));
}
