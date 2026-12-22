import { describe, expect, it } from "vitest";
import { KB_SEED } from "./kbArticles";
import { chunkCount } from "./mock";
import { kbStats } from "./analytics";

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

  it("статистика: відповіді і прогалини дають усі звернення, поріг 0.72 не знижено", () => {
    const docs = KB_SEED.map((s) => ({ id: s.id, title: s.title }));
    const s = kbStats("week", docs);
    expect(s.calls).toBeGreaterThan(0);
    expect(s.answeredShare).toBeGreaterThan(0);
    expect(s.answeredShare).toBeLessThanOrEqual(1);
    for (const q of s.topQueries) {
      if (q.answered) expect(q.docId).not.toBeNull();
      else expect(q.docId).toBeNull();
    }
    expect(s.topDocs.every((d) => d.avgDistance <= 0.72)).toBe(true);
  });
});
