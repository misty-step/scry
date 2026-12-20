// The same identifiers drive provider requests and public release metadata.
export const models = {
  recall: "typesafe/jev-1.16",
  multimodal: "google/gemini-decision-2",
  drafting: "google/gemini-helium",
} as const;

// OpenRouter can return a dated revision. Keep both names so a learner's
// review still identifies the actual model after a reload or retry.
export function receipt(served: string) {
  const model = Object.values(models).find(
    (id) => served === id || served.startsWith(id + "-"),
  );
  return model ? { model, served_model: served } : {};
}
