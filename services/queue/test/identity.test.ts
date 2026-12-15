import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canonicalizeLink, identityFromLinks, mergeSourceLinks } from "../src/identity.ts";

const key = (s: string) => canonicalizeLink(s)?.key ?? null;
const keys = (s: string) => {
  const l = canonicalizeLink(s);
  return l ? [l.key, ...l.aliases] : [];
};

describe("Slack links", () => {
  it("message permalink -> slack:<channel>:<ts>", () => {
    assert.equal(
      key("https://example.slack.com/archives/C0TEST0001/p1900000003000003"),
      "slack:C0TEST0001:1900000003.000003",
    );
  });

  it("reply permalink keys on the reply itself; the thread root is a weak key", () => {
    const l = canonicalizeLink(
      "https://example.slack.com/archives/C0TEST0002/p1900000004000004?thread_ts=1900000001.000001&cid=C0TEST0002",
    );
    assert.equal(l?.key, "slack:C0TEST0002:1900000004.000004");
    assert.deepEqual(l?.aliases, ["slack-ts:1900000004.000004"]);
    assert.deepEqual(l?.weak, ["slack:C0TEST0002:1900000001.000001", "slack-ts:1900000001.000001"]);
  });

  it("two replies in one thread get different keys and share only the weak thread key", () => {
    const a = canonicalizeLink(
      "https://example.slack.com/archives/C0TEST0003/p1900000005000005?thread_ts=1900000002.000002&cid=C0TEST0003",
    );
    const b = canonicalizeLink(
      "https://example.slack.com/archives/C0TEST0003/p1900000006000006?thread_ts=1900000002.000002&cid=C0TEST0003",
    );
    assert.notEqual(a?.key, b?.key);
    assert.deepEqual(a?.weak, b?.weak);
    const strongA = new Set([a?.key, ...(a?.aliases ?? [])]);
    assert.ok(![b?.key, ...(b?.aliases ?? [])].some((k) => strongA.has(k)));
  });

  it("a top-level message, and a reply whose thread_ts is itself, have no weak keys", () => {
    assert.deepEqual(
      canonicalizeLink("https://example.slack.com/archives/C0TEST0003/p1900000002000002")?.weak,
      [],
    );
    assert.deepEqual(
      canonicalizeLink(
        "https://example.slack.com/archives/C0TEST0003/p1900000002000002?thread_ts=1900000002.000002",
      )?.weak,
      [],
    );
  });

  it("enterprise host, trailing slash, wrappers and trailing punctuation", () => {
    const want = "slack:C0TEST0004:1900000003.000003";
    assert.equal(
      key("https://example.enterprise.slack.com/archives/C0TEST0004/p1900000003000003/"),
      want,
    );
    assert.equal(key("<https://example.slack.com/archives/C0TEST0004/p1900000003000003>"), want);
    assert.equal(
      key("<https://example.slack.com/archives/C0TEST0004/p1900000003000003|thread>"),
      want,
    );
    assert.equal(key("[ask](https://example.slack.com/archives/C0TEST0004/p1900000003000003)"), want);
    assert.equal(key("https://example.slack.com/archives/C0TEST0004/p1900000003000003)."), want);
  });

  it("web client thread URL", () => {
    assert.equal(
      key("https://app.slack.com/client/T0TEAM/C0TEST0005/thread/C0TEST0005-1900000003.000003"),
      "slack:C0TEST0005:1900000003.000003",
    );
  });

  it("short forms from digests overlap the full permalink", () => {
    const full = new Set(
      keys(
        "https://example.slack.com/archives/C0TEST0006/p1900000004000004?thread_ts=1900000001.000001&cid=C0TEST0006",
      ),
    );
    for (const short of [
      "C0TEST0006 p1900000004000004",
      "C0TEST0006/p1900000004000004",
      "#on-prem p1900000004000004",
      "p1900000004000004",
    ]) {
      assert.ok(
        keys(short).some((k) => full.has(k)),
        `${short} should overlap`,
      );
    }
  });

  it("canonical keys round-trip", () => {
    assert.equal(key("slack:C0TEST0007:1900000003.000003"), "slack:C0TEST0007:1900000003.000003");
    assert.equal(key("slack:c0test0007:p1900000003000003"), "slack:C0TEST0007:1900000003.000003");
  });

  it("a channel link with no message is just a URL", () => {
    assert.equal(
      key("https://example.slack.com/archives/C0TEST0008"),
      "url:https://example.slack.com/archives/C0TEST0008",
    );
  });
});

describe("Linear", () => {
  it("bare ids are uppercased", () => {
    assert.equal(key("DEMO-42"), "linear:DEMO-42");
    assert.equal(key("demo-42"), "linear:DEMO-42");
    assert.equal(key("linear:demo-42"), "linear:DEMO-42");
  });
  it("issue URL with or without slug", () => {
    assert.equal(
      key("https://linear.app/example/issue/DEMO-42/launch-update"),
      "linear:DEMO-42",
    );
    assert.equal(key("https://linear.app/example/issue/demo-42"), "linear:DEMO-42");
    assert.equal(key("linear.app/example/issue/DEMO-42"), "linear:DEMO-42");
  });
  it("project ids and project URLs", () => {
    assert.equal(key("P-DEMO-4679"), "linear:P-DEMO-4679");
    assert.equal(
      key("https://linear.app/example/project/oversized-plans-1a2b3c4d5e6f/overview"),
      "linear:project:1a2b3c4d5e6f",
    );
  });
  it("a comment URL keys on the comment; its issue is a weak key", () => {
    const l = canonicalizeLink(
      "https://linear.app/example/issue/DEMO-42/launch#comment-1A2b3c4d",
    );
    assert.equal(l?.key, "linear:DEMO-42#comment-1a2b3c4d");
    assert.deepEqual(l?.weak, ["linear:DEMO-42"]);
    assert.equal(l?.openable, true);
    // The key round-trips; other fragments still key on the issue.
    assert.deepEqual(canonicalizeLink("linear:demo-42#comment-1a2b3c4d")?.weak, [
      "linear:DEMO-42",
    ]);
    assert.equal(key("linear:DEMO-42#comment-1a2b3c4d"), "linear:DEMO-42#comment-1a2b3c4d");
    assert.equal(key("https://linear.app/example/issue/DEMO-42/x#activity"), "linear:DEMO-42");
    assert.equal(key("linear:DEMO-42#activity"), null);
  });
  it("two comments on one issue share only the weak issue key; the bare issue stays strong", () => {
    const r = identityFromLinks([
      "https://linear.app/example/issue/DEMO-1/x#comment-aaaa1111",
      "https://linear.app/example/issue/DEMO-1/x#comment-bbbb2222",
    ]);
    assert.deepEqual(r.strong, [
      "linear:DEMO-1#comment-aaaa1111",
      "linear:DEMO-1#comment-bbbb2222",
    ]);
    assert.deepEqual(r.weak, ["linear:DEMO-1"]);
    assert.deepEqual(identityFromLinks(["DEMO-1", "linear:DEMO-1#comment-aaaa1111"]).weak, []);
  });
});

describe("T3 threads", () => {
  it("explicit key, MCP thread ids and app URLs", () => {
    assert.equal(key("t3:abc-123"), "t3:abc-123");
    assert.equal(
      key("mcp:11111111-2222-4333-8444-555555555555"),
      "t3:mcp:11111111-2222-4333-8444-555555555555",
    );
    assert.equal(key("t3code://app/#/env-1/thread-9"), "t3:thread-9");
    assert.equal(key("t3code://app/#/threads/env-1/mcp%3Aabc"), "t3:mcp:abc");
    assert.equal(key("t3code-dev://app/#/env-1/thread-9"), "t3:thread-9");
  });
  it("non-thread app routes are not threads", () => {
    assert.equal(key("t3code://app/#/settings/general")?.startsWith("t3:"), false);
  });
  it("a turn keys on t3:<thread>#<turn>; its thread is a weak key", () => {
    for (const link of [
      "t3:thread-9#run-2",
      "t3code://app/#/env-1/thread-9?turn=run-2",
      "t3code://app/#/threads/env-1/thread-9?turn=run-2",
    ]) {
      const l = canonicalizeLink(link);
      assert.equal(l?.key, "t3:thread-9#run-2", link);
      assert.deepEqual(l?.weak, ["t3:thread-9"], link);
    }
    assert.equal(key("t3:mcp:launch:e83a#run-2"), "t3:mcp:launch:e83a#run-2");
    assert.deepEqual(canonicalizeLink("t3:mcp:launch:e83a")?.weak, []);
    assert.equal(key("t3:thread-9#"), null);
    assert.equal(key("t3:#run-2"), null);
  });
});

describe("files", () => {
  it("absolute paths and file URLs normalize to file:<path>", () => {
    assert.equal(key("/tmp/reports/./orchard//it.md"), "file:/tmp/reports/orchard/it.md");
    assert.equal(key("file:///tmp/reports/it%20report.md"), "file:/tmp/reports/it report.md");
    assert.equal(key("file:/tmp/reports/"), "file:/tmp/reports");
  });
  it("relative and home paths are not recognized", () => {
    assert.equal(key("reports/it.md"), null);
    assert.equal(key("~/reports/it.md"), null);
  });
});

describe("quick capture", () => {
  const id = "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE";
  it("capture:<uuid> keys on the lowercased id and opens nothing", () => {
    const l = canonicalizeLink(`capture:${id}`);
    assert.equal(l?.type, "capture");
    assert.equal(l?.key, `capture:${id.toLowerCase()}`);
    assert.deepEqual(l?.aliases, []);
    assert.deepEqual(l?.weak, []);
    assert.equal(l?.openable, false);
    assert.equal(key(`url:capture:${id}`), `capture:${id.toLowerCase()}`);
  });
  it("anything but a UUID is not a capture, and not a URL either", () => {
    assert.equal(key("capture:my-task"), null);
    assert.equal(key("capture:"), null);
    assert.equal(key(`capture:${id}-extra`), null);
  });
  it("two captures are two cards; one capture merges with itself", () => {
    const other = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
    assert.deepEqual(identityFromLinks([`capture:${id}`, `capture:${other}`]).strong, [
      `capture:${id.toLowerCase()}`,
      `capture:${other}`,
    ]);
    assert.deepEqual(mergeSourceLinks([`capture:${id}`], [`capture:${id.toLowerCase()}`]), [
      `capture:${id}`,
    ]);
  });
});

describe("other URLs", () => {
  it("normalizes host case, www, trailing slash, fragment, tracking params and param order", () => {
    const want = "url:https://example.com/doc?a=1&b=2";
    assert.equal(key("https://WWW.Example.com/doc/?b=2&utm_source=x&a=1#section"), want);
    assert.equal(key("https://example.com/doc?a=1&b=2"), want);
  });
  it("garbage is not a link", () => {
    assert.equal(key("the vendor ask"), null);
    assert.equal(key(""), null);
  });
});

describe("identityFromLinks and mergeSourceLinks", () => {
  it("splits strong and weak keys; a root that a link names directly stays strong", () => {
    const reply =
      "https://example.slack.com/archives/C0TEST0011/p1900000004000004?thread_ts=1900000001.000001";
    const r = identityFromLinks([reply]);
    assert.deepEqual(r.strong, [
      "slack:C0TEST0011:1900000004.000004",
      "slack-ts:1900000004.000004",
    ]);
    assert.deepEqual(r.weak, ["slack:C0TEST0011:1900000001.000001", "slack-ts:1900000001.000001"]);
    assert.deepEqual(r.keys, [...r.strong, ...r.weak]);
    const both = identityFromLinks([
      reply,
      "https://example.slack.com/archives/C0TEST0011/p1900000001000001",
    ]);
    assert.deepEqual(both.weak, []);
    assert.ok(both.strong.includes("slack:C0TEST0011:1900000001.000001"));
  });

  it("collects keys and reports unrecognized input", () => {
    const r = identityFromLinks([
      "DEMO-1",
      "nonsense words",
      "https://example.slack.com/archives/C0TEST0009/p1900000003000003",
    ]);
    assert.deepEqual(r.unrecognized, ["nonsense words"]);
    assert.ok(r.keys.includes("linear:DEMO-1"));
    assert.ok(r.keys.includes("slack:C0TEST0009:1900000003.000003"));
  });
  it("keeps one link per thing and prefers the openable form", () => {
    const merged = mergeSourceLinks(
      ["C0TEST0010 p1900000004000004", "DEMO-2"],
      [
        "https://example.slack.com/archives/C0TEST0010/p1900000004000004?thread_ts=1900000001.000001",
        "https://linear.app/example/issue/DEMO-2/x",
      ],
    );
    assert.deepEqual(merged, [
      "https://example.slack.com/archives/C0TEST0010/p1900000004000004?thread_ts=1900000001.000001",
      "https://linear.app/example/issue/DEMO-2/x",
    ]);
  });
});
