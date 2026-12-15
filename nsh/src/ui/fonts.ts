import geistRegular from "../../assets/fonts/geist-latin-400-normal.ttf";
import geistMedium from "../../assets/fonts/geist-latin-500-normal.ttf";
import geistSemibold from "../../assets/fonts/geist-latin-600-normal.ttf";
import sourceSerifRegular from "../../assets/fonts/source-serif-4-latin-400-normal.ttf";
import sourceSerifItalic from "../../assets/fonts/source-serif-4-latin-400-italic.ttf";
import sourceSerifSemibold from "../../assets/fonts/source-serif-4-latin-600-normal.ttf";
import geistMonoRegular from "../../assets/fonts/geist-mono-latin-400-normal.ttf";

export const FONT_FAMILY = {
  sans: geistRegular,
  serif: sourceSerifRegular,
  mono: geistMonoRegular,
} as const;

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
