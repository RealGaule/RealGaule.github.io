// Rihla — dimension definitions.
// Every dimension has a metric computed from a finished plan (0..100, higher = more of it),
// and a selection role that biases which places the planner picks.
// User settings per dimension: "must" | "important" | "neutral" | "avoid".

export const LEVELS = ["must", "important", "neutral", "avoid"];

// weight used when scoring a plan on this dimension
export const SCORE_W = { must: 4, important: 3, neutral: 0.5, avoid: 2 };
// weight used when choosing places (interest dims)
export const PICK_W = { must: 2.2, important: 1.3, neutral: 0.15, avoid: -1.6 };

export const INTERESTS = ["landmark", "culture", "museum", "desert", "mountain", "beach", "shopping", "food",
  "themepark", "nightlife", "nature", "photo", "adventure"];

const I = (id, label, icon, blurb) => ({ id, group: "interests", label, icon, blurb, kind: "interest", tag: id });

export const DIMENSIONS = [
  // ---- cost
  { id: "budget_fit", group: "cost", label: "Stay within budget", icon: "wallet", kind: "metric",
    blurb: "Total cost stays inside the budget you set." },
  { id: "value", group: "cost", label: "Value for money", icon: "coins", kind: "metric",
    blurb: "Favour free and low-cost places that are still worth it." },
  { id: "luxury", group: "cost", label: "Luxury", icon: "gem", kind: "metric",
    blurb: "Upscale hotels, fine dining and premium experiences." },
  // ---- pace
  { id: "relaxed", group: "pace", label: "Relaxed pace", icon: "hourglass", kind: "metric",
    blurb: "Fewer hours of sightseeing a day, more free time." },
  { id: "late_starts", group: "pace", label: "Late starts", icon: "sunrise", kind: "metric",
    blurb: "No early alarms: first activity at 10:00 or later." },
  { id: "few_moves", group: "pace", label: "Few hotel changes", icon: "bed", kind: "metric",
    blurb: "Stay in one or two hotels instead of moving around." },
  { id: "low_transit", group: "pace", label: "Little time in transit", icon: "route", kind: "metric",
    blurb: "Short drives and rides between places." },
  // ---- interests
  I("landmark", "Iconic landmarks", "tower", "Burj Khalifa, Grand Mosque, Louvre and the famous skyline."),
  I("culture", "Culture & heritage", "lantern", "Old souks, forts, heritage districts and Emirati traditions."),
  I("museum", "Museums & art", "frame", "World-class museums, galleries and art districts."),
  I("desert", "Desert", "dune", "Dunes, desert camps, safaris and starry nights."),
  I("mountain", "Mountains & hiking", "mountain", "Hajar mountains, Jebel Jais, wadis and trails."),
  I("beach", "Beaches & islands", "wave", "Swimming, snorkelling, beach clubs and islands."),
  I("shopping", "Shopping & souks", "bag", "Malls, markets and souks."),
  I("food", "Food", "dish", "Emirati cuisine, food tours, markets and great restaurants."),
  I("themepark", "Theme & water parks", "ferris", "Ferrari World, Warner Bros., waterparks."),
  I("nightlife", "Nightlife", "moon", "Rooftops, beach clubs and evenings out."),
  I("nature", "Wildlife & nature", "leaf", "Mangroves, flamingos, wildlife parks and oases."),
  I("photo", "Photography", "camera", "Places that look spectacular, at the right light."),
  I("adventure", "Adventure & thrills", "bolt", "Ziplines, skydiving, dune bashing, kayaking."),
  // ---- geography
  { id: "coverage", group: "geography", label: "See many emirates", icon: "map", kind: "metric",
    blurb: "Visit several of the seven emirates, not only Dubai." },
  { id: "offbeat", group: "geography", label: "Off the beaten path", icon: "compass", kind: "metric",
    blurb: "Places most tourists miss." },
  { id: "avoid_crowds", group: "geography", label: "Avoid crowds", icon: "people", kind: "metric",
    blurb: "Less crowded places and quieter times of day." },
  // ---- who
  { id: "kids", group: "who", label: "Kid-friendly", icon: "kid", kind: "metric",
    blurb: "Everything works for young children." },
  { id: "seniors", group: "who", label: "Easy for seniors", icon: "cane", kind: "metric",
    blurb: "Little walking, shade, seating, gentle pace." },
  { id: "wheelchair", group: "who", label: "Wheelchair access", icon: "wheel", kind: "metric",
    blurb: "Step-free places only." },
  // ---- climate & customs
  { id: "heat_safe", group: "customs", label: "Heat-safe timing", icon: "sun", kind: "metric",
    blurb: "In hot months, stay indoors between 11:00 and 16:00." },
  { id: "alcohol", group: "customs", label: "Evenings with a drink", icon: "glass", kind: "metric",
    blurb: "Some evenings at places that serve alcohol. Set to Avoid for alcohol-free trips." },
  { id: "local_life", group: "customs", label: "Local life", icon: "tea", kind: "metric",
    blurb: "Emirati food, markets and neighbourhoods where residents go." },
];

export const DIM_BY_ID = Object.fromEntries(DIMENSIONS.map(d => [d.id, d]));

export const GROUPS = [
  { id: "interests", label: "What you love" },
  { id: "pace", label: "Pace" },
  { id: "cost", label: "Money" },
  { id: "geography", label: "Where" },
  { id: "who", label: "Who's travelling" },
  { id: "customs", label: "Climate & customs" },
];

// Presets: only the dimensions they change; everything else stays "neutral".
export const PRESETS = {
  "first-timer": { label: "First-timer", prefs: { landmark: "must", culture: "important", photo: "important",
      desert: "important", food: "important", low_transit: "important", heat_safe: "important" } },
  "family": { label: "Family with kids", prefs: { kids: "must", themepark: "important", beach: "important",
      nature: "important", relaxed: "important", heat_safe: "must", few_moves: "important", nightlife: "avoid", alcohol: "avoid" } },
  "culture": { label: "Culture lover", prefs: { culture: "must", museum: "important", food: "important",
      local_life: "important", coverage: "important", themepark: "avoid" } },
  "adventure": { label: "Adventure", prefs: { adventure: "must", mountain: "important", desert: "important",
      nature: "important", offbeat: "important", coverage: "important" } },
  "luxury": { label: "Luxury escape", prefs: { luxury: "must", beach: "important", food: "important",
      relaxed: "important", late_starts: "important", few_moves: "important" } },
  "budget": { label: "Budget backpacker", prefs: { budget_fit: "must", value: "important", culture: "important",
      local_life: "important", food: "important", luxury: "avoid" } },
  "seniors": { label: "Easy-going seniors", prefs: { seniors: "must", relaxed: "must", heat_safe: "must",
      few_moves: "important", culture: "important", landmark: "important", adventure: "avoid" } },
};

export function defaultPrefs() {
  return Object.fromEntries(DIMENSIONS.map(d => [d.id, "neutral"]));
}
