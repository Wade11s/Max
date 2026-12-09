# Blind UI review

Goal: judge which design is best, per screen, for a personal reading app on macOS. You do not know which image is which product or version. Do not guess authorship; judge only what you see.

`sets/<theme>-<view>-{A..D}.jpg`: three or four designs of the same screen (dark screens have four, light screens three). Rank them per screen. Ignore grey padding bars; images were letterboxed to one size.
`pairs/<name>-{A,B}.jpg`: two designs of a chart view and of an AI chat answer being streamed. Pick the better one.

Score every image 1-5 on each criterion: hierarchy, information density, hairline use, restraint with the accent colour, completeness of interaction states visible, motion cues visible in a still (spinners, busy states), mixed Chinese/English typesetting. For the chart pair, also: does the chart answer the question its own heading asks?

Output one file, `/private/tmp/ui-review-packet-v2/REVIEW.md`: a table per screen (image, the 7 scores, rank), then for each screen two sentences on the decisive difference, then a list of the three worst concrete problems you saw in any image with its filename. Cite only what is visible. Do not open anything outside /private/tmp/ui-review-packet-v2.
