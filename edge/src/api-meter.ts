// Access and unspent balance mirror store/reservation.go, including the
// expiring no-card trial and the seven-day payment grace period.
export const access = `(status='active' OR (status='trialing' AND (customer_ref<>'' OR period_end>unixepoch()))
 OR (status='past_due' AND past_due_since>=unixepoch()-604800))`;
export const available = `(allowance_micros-period_used_micros+
 CASE WHEN customer_ref='' THEN -period_overage_micros ELSE topup_micros END -
 coalesce((SELECT sum(amount) FROM reservations WHERE user_id=subscriptions.user_id),0))`;

export async function metered(
  db: D1Database,
  uid: number,
  kind: "judge" | "draft",
  dispatch: () => Promise<Response>,
  previewCap?: number,
): Promise<Response> {
  const id = crypto.randomUUID(),
    // Even a full 262k-token multimodal context at $0.10/M fits this hold.
    hold =
      kind === "judge" ? (previewCap === undefined ? 10000 : 30000) : 50000;
  const held = await db
    .prepare(
      `INSERT INTO reservations(id,user_id,amount,created_at)
  SELECT ?1,user_id,?2,unixepoch() FROM subscriptions WHERE user_id=?3 AND ${access} AND ${available}>=?2
 AND (?4 IS NULL OR (SELECT coalesce(sum(cost_micros),0) FROM usage)
 + (SELECT coalesce(sum(amount),0) FROM reservations) + ?2 <= ?4)
 RETURNING id`,
    )
    .bind(id, hold, uid, previewCap ?? null)
    .first();
  if (!held) return new Response(null, { status: 402 });

  // An ambiguous provider outcome keeps its reservation for reconciliation.
  const result = await dispatch();
  const release = db
    .prepare("DELETE FROM reservations WHERE user_id=? AND id=?")
    .bind(uid, id);
  if (!result.ok) {
    if ([400, 401, 402, 403, 404, 429].includes(result.status))
      await release.run();
    return result;
  }
  const json = await result.clone().json<{
    model: string;
    usage?: {
      cost: number;
      input_tokens?: number;
      output_tokens?: number;
      prompt_tokens?: number;
      completion_tokens?: number;
    };
  }>();
  const u = json.usage;
  if (!u || !Number.isFinite(u.cost) || u.cost < 0 || !json.model)
    return new Response(null, { status: 503 });
  const cost = Math.ceil(u.cost * 1e6);
  const debit =
    "min(?3,?4,max(0,allowance_micros-period_used_micros+topup_micros))";
  const fromPlan = `min(${debit},max(0,allowance_micros-period_used_micros))`;
  await db.batch([
    db
      .prepare(
        `INSERT INTO usage(user_id,at,kind,model,input_tokens,output_tokens,cost_micros)
   SELECT user_id,unixepoch(),?,?,?, ?,? FROM reservations WHERE user_id=? AND id=?`,
      )
      .bind(
        kind,
        json.model,
        u.prompt_tokens ?? u.input_tokens ?? 0,
        u.completion_tokens ?? u.output_tokens ?? 0,
        cost,
        uid,
        id,
      ),
    db
      .prepare(
        `UPDATE subscriptions SET period_used_micros=period_used_micros+${fromPlan},
   topup_micros=topup_micros-${debit}+${fromPlan},period_overage_micros=period_overage_micros+?3-${debit}
   WHERE user_id=?1 AND EXISTS(SELECT 1 FROM reservations WHERE user_id=?1 AND id=?2)`,
      )
      .bind(uid, id, cost, hold),
    release,
  ]);
  return result;
}
