import assert from "node:assert/strict";
import { it } from "node:test";

// Load the formatter as it would be initialized by separate containers.
async function inZone(zone?: string): Promise<typeof import("../src/time.ts")> {
  const saved = process.env.ATELIER_TIME_ZONE;
  try {
    if (zone === undefined) delete process.env.ATELIER_TIME_ZONE;
    else process.env.ATELIER_TIME_ZONE = zone;
    const url = new URL("../src/time.ts", import.meta.url);
    url.searchParams.set("zone", zone ?? "default");
    return await import(url.href);
  } finally {
    if (saved === undefined) delete process.env.ATELIER_TIME_ZONE;
    else process.env.ATELIER_TIME_ZONE = saved;
  }
}

it("uses UTC before profile setup and rejects an unknown timezone", async () => {
  const time = await inZone();
  assert.equal(time.TIME_ZONE, "UTC");
  assert.equal(time.normalizeDeadline("2030-01-08T09:00"), "2030-01-08T09:00:00.000Z");
  await assert.rejects(inZone("Invalid/Nowhere"), RangeError);
});

it("uses the profile day for local dates and preserves explicit offsets", async () => {
  const time = await inZone("Asia/Kathmandu");
  const now = Date.parse("2030-01-07T19:00:00Z");
  assert.equal(time.localDate(now), "2030-01-08");
  assert.equal(time.localDayStartMs(now), Date.parse("2030-01-07T18:15:00Z"));
  assert.equal(time.deadlineSortMs("2030-01-08"), Date.parse("2030-01-08T18:14:59Z"));
  assert.equal(time.normalizeDeadline("2030-01-08T09:00"), "2030-01-08T03:15:00.000Z");
  assert.equal(time.normalizeDeadline("2030-01-08T09:00+01:00"), "2030-01-08T08:00:00.000Z");
});

it("handles short and long days across daylight saving changes", async () => {
  const time = await inZone("Europe/Paris");
  const dayHours = (date: string) => {
    const start = time.localDayStartMs(Date.parse(date + "T12:00Z"));
    return (time.deadlineSortMs(date) + 1000 - start) / 3600000;
  };
  assert.equal(dayHours("2030-03-31"), 23);
  assert.equal(dayHours("2030-10-27"), 25);
});
