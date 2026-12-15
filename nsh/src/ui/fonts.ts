import geistRegular from "../../assets/fonts/geist-latin-400-normal.woff2";
import geistMedium from "../../assets/fonts/geist-latin-500-normal.woff2";
import geistSemibold from "../../assets/fonts/geist-latin-600-normal.woff2";
import sourceSerifRegular from "../../assets/fonts/source-serif-4-latin-400-normal.woff2";
import sourceSerifItalic from "../../assets/fonts/source-serif-4-latin-400-italic.woff2";
import sourceSerifSemibold from "../../assets/fonts/source-serif-4-latin-600-normal.woff2";
import geistMonoRegular from "../../assets/fonts/geist-mono-latin-400-normal.woff2";

// Reading every imported name keeps registration in the module that App loads.
export const REGISTERED_FONT_FAMILIES = [
  geistRegular,
  geistMedium,
  geistSemibold,
  sourceSerifRegular,
  sourceSerifItalic,
  sourceSerifSemibold,
  geistMonoRegular,
];
