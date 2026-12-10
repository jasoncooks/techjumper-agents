import test, { after } from "node:test";
import assert from "node:assert/strict";
import { NICHES } from "@tj/core";
import { closeTestDb } from "@tj/db/testing";
import { setupServerTest } from "./helpers.js";
import { leadScripts, runSimulation } from "../simulator.js";

after(async () => {
  await closeTestDb();
});

for (const niche of NICHES) {
  test(`${niche} simulator script books a normal lead and hands off an emergency`, async () => {
    const { deps, tenant } = await setupServerTest();
    const fixture = await tenant({ niche, businessName: `${niche} test` });
    const slug = fixture.tenant.slug;
    const phone = "+16175550123";

    let conversationId: string | null = null;
    for (const step of leadScripts[niche].scenario1) {
      const result = await runSimulation(deps, { tenantSlug: slug, kind: step.kind, phone, body: step.body });
      conversationId = result.conversationId ?? conversationId;
    }

    assert.ok(conversationId);
    const conversation = await fixture.repo.getConversation(conversationId);
    assert.equal(conversation?.status, "booked");
    const bookings = await fixture.repo.getBookingsByConversation(conversationId);
    assert.equal(bookings.length, 1);

    const emergency = await runSimulation(deps, {
      tenantSlug: slug,
      kind: "sms",
      phone: "+16175550124",
      body: leadScripts[niche].emergency,
    });
    assert.ok(emergency.conversationId);
    const emergencyConversation = await fixture.repo.getConversation(emergency.conversationId);
    assert.equal(emergencyConversation?.status, "handoff");
  });
}
