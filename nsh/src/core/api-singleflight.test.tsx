import { expect, test } from "nsh/test";
import { listItems, open } from "../api/reader-core";
import { isolatedTestRoot } from "./test-fixtures";

test("api open is single-flight, shares an in-flight open, and rejects conflicts", async () => {
  const dirA = isolatedTestRoot("api-a");
  const dirB = isolatedTestRoot("api-b");
  const opening = open(dirA);
  const openingAgain = open(dirA);
  const listing = listItems();
  const [report, reportAgain, items] = await Promise.all([
    opening,
    openingAgain,
    listing,
  ]);
  expect(report.dataDir).toBe(dirA);
  expect(reportAgain).toBe(report);
  expect(items).toEqual([]);
  await expect(open(dirB)).rejects.toMatchObject({ code: "conflict" });
  expect(await listItems()).toEqual([]);
});
