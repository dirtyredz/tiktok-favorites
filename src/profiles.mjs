// Store profiles: the category vocabulary a store uses. `ai` is the default; `food` is a separate store (own --home).
export const PROFILES = {
  ai: {
    name: "ai",
    categories: ["reminder", "harness", "build-idea", "learn"],
    actionRequired: ["harness", "build-idea"],
  },
  food: { name: "food", categories: ["dinner", "treats", "other"], actionRequired: [] },
};

export function resolveProfile(name) {
  const profile = PROFILES[name ?? "ai"];
  if (!profile) throw new Error(`unknown profile ${name} (use ${Object.keys(PROFILES).join("/")})`);
  return profile;
}

export const profileOf = (ledger) => resolveProfile(ledger.getSetting("profile"));
