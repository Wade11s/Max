import sourceSerifRegular from "../../assets/fonts/source-serif-4-latin-400-normal.ttf";
import sourceSerifItalic from "../../assets/fonts/source-serif-4-latin-400-italic.ttf";
import sourceSerifSemibold from "../../assets/fonts/source-serif-4-latin-600-normal.ttf";

// Only the reader serif is bundled. my-theme's `font-sans` prefers Inter Variable
// and then the platform UI sans, and `font-mono` the platform monospace: those
// fallbacks are the design, so no sans or mono face is registered here. A bundled
// face whose name is not in a theme stack can never render.
export const REGISTERED_FONT_FAMILIES = [
  sourceSerifRegular,
  sourceSerifItalic,
  sourceSerifSemibold,
];
