import { describe, expect, it } from "vitest";
import { toKbHits, toKbLibrary, type LiveKbDocs } from "./admin";

const raw: LiveKbDocs = {
  collection: "travel_kb",
  max_distance: 0.72,
  embedding: "ONNX MiniLM L6 v2",
  documents: [
    { id: "insurance", text: "Schengen entry requires medical insurance." },
    { id: "visa-free", text: "Citizens of certain countries can enter without a visa." },
  ],
};

describe("toKbLibrary", () => {
  it("keeps the collection metadata and uses the id as the title, since ChromaDB stores no titles", () => {
    const lib = toKbLibrary(raw);
    expect(lib).toMatchObject({ collection: "travel_kb", maxDistance: 0.72, embedding: "ONNX MiniLM L6 v2" });
    expect(lib.docs[0]).toEqual({ id: "insurance", title: "insurance", text: "Schengen entry requires medical insurance." });
    expect(lib.docs).toHaveLength(2);
  });
});

describe("toKbHits", () => {
  it("maps search results to hits with the document id and distance", () => {
    expect(toKbHits([{ doc_id: "insurance", text: "x", distance: 0.2923 }])).toEqual([
      { doc: "insurance", title: "insurance", distance: 0.2923 },
    ]);
  });

  it("returns no hits when nothing is inside the threshold", () => {
    expect(toKbHits([])).toEqual([]);
  });
});
