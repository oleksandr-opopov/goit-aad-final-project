import { describe, expect, it } from "vitest";
import { toFeedback, toOrder, toOrderDetail, type LiveOrderDetail, type LiveOrderRow } from "./admin";

const row: LiveOrderRow = {
  request_id: "req_1",
  booking_id: "BK-7F3A21C0",
  city: "Париж",
  nights: 3,
  total_cost_eur: "390.00",
  status: "confirmed",
  updated_at: "2026-12-22T11:05:00.000Z",
  client_id: "C-0003",
  payment_status: "paid",
  post_booking_done: true,
};

describe("toOrder", () => {
  it("maps a confirmed, paid, finished booking", () => {
    const o = toOrder(row);
    expect(o).toMatchObject({
      id: "BK-7F3A21C0",
      customerId: "C-0003",
      city: "Париж",
      hotel: "",
      totalEur: 390,
      currency: "EUR",
      order: "confirmed",
      payment: "paid",
      steps: "done",
      tracking: "active",
      state: "confirmed",
    });
  });

  it("leaves the customer empty when the booking has no audit link", () => {
    expect(toOrder({ ...row, client_id: null }).customerId).toBe("");
  });

  it("treats a missing payment as pending and an unfinished post-booking as scheduled", () => {
    const o = toOrder({ ...row, payment_status: null, post_booking_done: false });
    expect(o.payment).toBe("pending");
    expect(o.steps).toBe("scheduled");
  });

  it("marks a cancelled booking as cancelled in order, steps and tracking", () => {
    const o = toOrder({ ...row, status: "cancelled" });
    expect(o).toMatchObject({ order: "cancelled", steps: "cancelled", tracking: "cancelled", state: "pending" });
  });

  it("falls back to the request id when there is no booking id", () => {
    expect(toOrder({ ...row, booking_id: null }).id).toBe("req_1");
  });
});

describe("toOrderDetail", () => {
  const detail: LiveOrderDetail = {
    request_id: "req_1",
    booking_id: "BK-7F3A21C0",
    city: "Париж",
    nights: 3,
    total_cost_eur: "390.00",
    status: "confirmed",
    client_id: null,
    payments: [
      { status: "pending", provider_event_id: "e1", received_at: "2026-12-22T11:04:00.000Z" },
      { status: "paid", provider_event_id: "e2", received_at: "2026-12-22T11:06:00.000Z" },
    ],
    verifications: [
      { step: "post_booking", status: "ok", provider_event_id: "e3", received_at: "2026-12-22T11:07:00.000Z" },
      { step: "order", status: "ok", provider_event_id: "e4", received_at: "2026-12-22T11:03:00.000Z" },
    ],
  };

  it("orders the timeline oldest first and labels each event", () => {
    const o = toOrderDetail(detail);
    expect(o.timeline.map((t) => t.ts)).toEqual([
      "2026-12-22T11:03:00.000Z",
      "2026-12-22T11:04:00.000Z",
      "2026-12-22T11:06:00.000Z",
      "2026-12-22T11:07:00.000Z",
    ]);
    expect(o.timeline[0].text).toBe("Замовлення: виконано");
    expect(o.timeline[2].text).toBe("Оплату отримано");
    expect(o.createdAt).toBe("2026-12-22T11:03:00.000Z");
    expect(o.updatedAt).toBe("2026-12-22T11:07:00.000Z");
  });

  it("takes the payment status from the latest payment and the step flag from post_booking", () => {
    const o = toOrderDetail(detail);
    expect(o.payment).toBe("paid");
    expect(o.steps).toBe("done");
  });
});

describe("toFeedback", () => {
  it("keeps a known status and an absent quality as undefined", () => {
    const f = toFeedback({ id: "x", text: "[EMAIL_REDACTED] ок", status: "scored", quality: null, created_at: "t" });
    expect(f.status).toBe("scored");
    expect(f.quality).toBeUndefined();
    expect(f.textMasked).toBe("[EMAIL_REDACTED] ок");
  });

  it("falls back to event_pending for an unknown status", () => {
    expect(toFeedback({ id: "x", text: "t", status: "weird", quality: 4, created_at: "t" }).status).toBe("event_pending");
  });
});
