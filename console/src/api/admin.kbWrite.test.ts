import { afterEach, describe, expect, it, vi } from "vitest";
import { kbIndexState, toKbArticle, updateKbArticle, deleteKbArticle, type LiveKbArticle } from "./admin";

const live: LiveKbArticle = {
  id: "insurance",
  title: "Медичне страхування для Шенгену",
  category: "health",
  body: "Schengen travel medical insurance must cover at least 30,000 EUR.",
  version: 3,
  indexed_version: 2,
  indexed_at: "2026-12-22T10:00:00Z",
  updated_at: "2026-12-22T09:00:00Z",
  updated_by: "admin_fp.test",
};

afterEach(() => vi.unstubAllGlobals());

describe("kbIndexState", () => {
  it("never: ще не індексувалась", () => {
    expect(kbIndexState({ version: 1, indexedVersion: 0 })).toBe("never");
  });
  it("changed: в індексі стара версія", () => {
    expect(kbIndexState({ version: 3, indexedVersion: 2 })).toBe("changed");
  });
  it("indexed: версії збігаються", () => {
    expect(kbIndexState({ version: 2, indexedVersion: 2 })).toBe("indexed");
  });
});

describe("toKbArticle", () => {
  it("мапить snake_case у camelCase", () => {
    const a = toKbArticle(live);
    expect(a.indexedVersion).toBe(2);
    expect(a.updatedBy).toBe("admin_fp.test");
    expect(a.body).toBe(live.body);
  });
});

describe("запис статті", () => {
  it("PUT передає expected_version, актора і причину", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(live), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await updateKbArticle("insurance", { title: live.title, category: "health", body: live.body }, 3, "admin_fp.test", "оновлення тексту статті");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/admin/kb/articles/insurance");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(String(init.body))).toMatchObject({ expected_version: 3, actor_id: "admin_fp.test", reason: "оновлення тексту статті" });
  });

  it("409 віддає повідомлення про конфлікт версій", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "статтю змінили інші; оновіть сторінку і повторіть", code: "version_conflict" }), { status: 409 })));
    await expect(updateKbArticle("insurance", { title: live.title, category: "health", body: live.body }, 1, "admin_fp.test", "оновлення тексту статті")).rejects.toThrow("змінили інші");
  });

  it("видалення йде POST на /delete з причиною", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ deleted: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await deleteKbArticle("kb-1", "admin_fp.test", "тестове видалення статті");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/admin/kb/articles/kb-1/delete");
    expect(init.method).toBe("POST");
  });
});
