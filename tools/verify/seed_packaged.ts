// Seed a packaged-app scratch store from the committed loopback fixture.
// Bun-only development tool; it never ships with the app.
import { seedMacStore } from "../../nsh/.macos/seed-store";

await seedMacStore({ main: true, second: true, longTitle: true });
