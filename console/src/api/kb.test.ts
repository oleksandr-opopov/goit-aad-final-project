import { describe, expect, it } from "vitest";
import { KB_SEED } from "./kbArticles";
import { chunkCount } from "./mock";
import { toKbStats } from "./admin";

describe("База знань", () => {
  it("кожна стаття має унікальний ідентифікатор і текст", () => {
    const ids = KB_SEED.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of KB_SEED) expect(s.body.length).toBeGreaterThanOrEqual(40);
  });

  it("фрагменти рахуються мінімум один і зростають з довжиною тексту", () => {
    expect(chunkCount("коротко")).toBe(1);
    const long = Array.from({ length: 8 }, (_, i) => `Блок ${i}`).join("\n\n");
    expect(chunkCount(long)).toBe(4);
  });

  it("статистика з records: поля перекладаються у форму вкладки без зміни порогу", () => {
    const s = toKbStats({
      calls: 10, answered: 7, unanswered: 3, answered_share: 0.7, avg_distance: 0.41, docs_used: 2, docs_total: 5,
      top_docs: [{ doc_id: "visa-free", title: "Безвізовий режим", hits: 7, share: 1, avg_distance: 0.34 }],
      top_queries: [{ query: "віза", count: 3, answered: false, doc_id: null, doc_title: null }],
      hourly: [{ hour: "09:00", calls: 4 }],
    });
    expect(s.unansweredQueries).toBe(3);
    expect(s.topDocs[0]).toEqual({ docId: "visa-free", title: "Безвізовий режим", hits: 7, share: 1, avgDistance: 0.34 });
    expect(s.topQueries[0].docId).toBeNull();
    expect(s.answeredShare).toBe(0.7);
  });
});
